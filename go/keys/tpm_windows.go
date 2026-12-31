// The key in a Windows computer's TPM 2.0, through Windows' own key service, ncrypt.dll, and its Microsoft Platform Crypto
// Provider. No cgo and no other library.
package main

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"encoding/asn1"
	"encoding/binary"
	"errors"
	"io"
	"math/big"
	"syscall"
	"unsafe"
)

var (
	ncrypt         = syscall.NewLazyDLL("ncrypt.dll")
	ncOpenProvider = ncrypt.NewProc("NCryptOpenStorageProvider")
	ncSupported    = ncrypt.NewProc("NCryptIsAlgSupported")
	ncCreateKey    = ncrypt.NewProc("NCryptCreatePersistedKey")
	ncFinalizeKey  = ncrypt.NewProc("NCryptFinalizeKey")
	ncImportKey    = ncrypt.NewProc("NCryptImportKey")
	ncExportKey    = ncrypt.NewProc("NCryptExportKey")
	ncSignHash     = ncrypt.NewProc("NCryptSignHash")
	ncFreeObject   = ncrypt.NewProc("NCryptFreeObject")

	tpmProvider = wide("Microsoft Platform Crypto Provider")
	p256        = wide("ECDSA_P256")
	lockedForm  = wide("OpaqueKeyBlob") // the key as only this TPM opens it: the reference
	publicForm  = wide("ECCPUBLICBLOB")
)

// tbs.dll is Windows' own way to the TPM, below the key service.
var tbsDeviceInfo = syscall.NewLazyDLL("tbs.dll").NewProc("Tbsi_GetDeviceInfo")

// hasTPM says whether Windows knows a TPM 2.0 in this computer, ready or not.
func hasTPM() bool {
	var info struct{ structVersion, tpmVersion, interfaceType, revision uint32 } // TPM_DEVICE_INFO
	if tbsDeviceInfo.Find() != nil {
		return false
	}
	r, _, _ := tbsDeviceInfo.Call(unsafe.Sizeof(info), uintptr(unsafe.Pointer(&info)))
	return uint32(r) == 0 && info.tpmVersion == 2 // TPM_VERSION_20
}

const silent = 0x40 // NCRYPT_SILENT_FLAG, for each call that takes it: Windows asks the person nothing

func wide(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		panic(err)
	}
	return p
}

// tpm is the chip of a Windows computer. The key has no name in Windows and nothing of it stays there: asyx keeps its locked form.
type tpm struct{}

// provider opens the TPM's key service. A computer without a TPM 2.0 that Windows can use has none, or one that makes no P-256 key.
func provider() (uintptr, error) {
	if err := ncOpenProvider.Find(); err != nil {
		return 0, refusal{codeNoChip, sayNoChip, err.Error()}
	}
	var p uintptr
	if r, _, _ := ncOpenProvider.Call(uintptr(unsafe.Pointer(&p)), uintptr(unsafe.Pointer(tpmProvider)), 0); uint32(r) != 0 {
		return 0, notOpened(uint32(r), hasTPM)
	}
	if r, _, _ := ncSupported.Call(p, uintptr(unsafe.Pointer(p256)), 0); uint32(r) != 0 {
		_, _, _ = ncFreeObject.Call(p)
		return 0, refusal{codeNoChip, sayNoChip, "the TPM makes no P-256 key"}
	}
	return p, nil
}

func (tpm) available() bool {
	p, err := provider()
	if err != nil {
		return false
	}
	_, _, _ = ncFreeObject.Call(p)
	return true
}

func (tpm) make() ([]byte, error) {
	p, err := provider()
	if err != nil {
		return nil, err
	}
	defer ncFreeObject.Call(p)
	var k uintptr
	if r, _, _ := ncCreateKey.Call(p, uintptr(unsafe.Pointer(&k)), uintptr(unsafe.Pointer(p256)), 0, 0, 0); uint32(r) != 0 {
		return nil, refused("make a key", uint32(r))
	}
	defer ncFreeObject.Call(k)
	if r, _, _ := ncFinalizeKey.Call(k, silent); uint32(r) != 0 {
		return nil, refused("make a key in the TPM", uint32(r))
	}
	locked, err := export(k, lockedForm)
	if err != nil {
		return nil, err
	}
	return sealed(locked), nil
}

func export(k uintptr, form *uint16) ([]byte, error) {
	out := make([]byte, 4096)
	var n uint32
	if r, _, _ := ncExportKey.Call(k, 0, uintptr(unsafe.Pointer(form)), 0, uintptr(unsafe.Pointer(&out[0])), uintptr(len(out)), uintptr(unsafe.Pointer(&n)), 0); uint32(r) != 0 {
		return nil, refused("read the key", uint32(r))
	}
	return out[:n], nil
}

func (tpm) open(reference []byte) (crypto.Signer, error) {
	locked, err := unsealed(reference)
	if err != nil {
		return nil, err
	}
	p, err := provider()
	if err != nil {
		return nil, err
	}
	defer ncFreeObject.Call(p)
	var k uintptr
	if r, _, _ := ncImportKey.Call(p, 0, uintptr(unsafe.Pointer(lockedForm)), 0, uintptr(unsafe.Pointer(&k)), uintptr(unsafe.Pointer(&locked[0])), uintptr(len(locked)), silent); uint32(r) != 0 {
		return nil, refused("open the key's reference", uint32(r))
	}
	public, err := publicOf(k)
	if err != nil {
		_, _, _ = ncFreeObject.Call(k)
		return nil, err
	}
	return &tpmKey{k, public}, nil // the handle lives as long as the helper, which serves one library and ends
}

// publicOf reads the public half: BCRYPT_ECCKEY_BLOB, "ECS1" and the length 32, then X and Y.
func publicOf(k uintptr) (*ecdsa.PublicKey, error) {
	b, err := export(k, publicForm)
	if err != nil {
		return nil, err
	}
	if len(b) != 72 || string(b[:4]) != "ECS1" || binary.LittleEndian.Uint32(b[4:]) != 32 {
		return nil, refusal{codeRunSetup, sayRunSetup, "not a P-256 public key"}
	}
	return &ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(b[8:40]), Y: new(big.Int).SetBytes(b[40:])}, nil
}

// tpmKey is a crypto.Signer whose private half is in the TPM.
type tpmKey struct {
	handle uintptr
	public *ecdsa.PublicKey
}

func (k *tpmKey) Public() crypto.PublicKey { return k.public }

func (k *tpmKey) Sign(_ io.Reader, digest []byte, opts crypto.SignerOpts) ([]byte, error) {
	if opts.HashFunc() != crypto.SHA256 || len(digest) != 32 {
		return nil, errors.New("the helper signs only SHA-256")
	}
	rs := make([]byte, 64)
	var n uint32
	if r, _, _ := ncSignHash.Call(k.handle, 0, uintptr(unsafe.Pointer(&digest[0])), uintptr(len(digest)), uintptr(unsafe.Pointer(&rs[0])), uintptr(len(rs)), uintptr(unsafe.Pointer(&n)), silent); uint32(r) != 0 {
		return nil, refused("sign", uint32(r))
	}
	if n != 64 {
		return nil, refusal{codeRunSetup, sayRunSetup, "not a P-256 signature"}
	}
	return asn1.Marshal(struct{ R, S *big.Int }{new(big.Int).SetBytes(rs[:32]), new(big.Int).SetBytes(rs[32:])})
}

var theChip chip = tpm{}
