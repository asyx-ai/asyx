package agent

import (
	"crypto"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"os"
	"path/filepath"
	"strings"
)

// This file alone reads an identity's private key and gives it to TLS. Other files hold an ownKey and never its bytes.

// keyFile is the name of an identity's key in its folder. An agent's key in the Mac's chip has instead a reference to it, refFile,
// and its public half, publicFile, beside the certificate; only the asyx key helper uses the reference (helper.go).
const (
	keyFile    = "private.pem.key"
	refFile    = "enclave-key.ref"
	publicFile = "enclave-key.pub"
)

// keyPlace says where an identity's key is: "file", a file in the identity's folder, or "enclave", the Mac's chip. Without its folder
// it is a file. Only an agent's key, the Computer's and an app's that accepts agents, in that app's own folder, is in the chip: its
// folder has the reference and no key file, and this computer reaches the helper. With ASYX_KEYS=file every key is a file and the
// helper is never started.
func keyPlace(id string, dir ...string) string {
	if len(dir) != 1 || !usesHelper() {
		return "file"
	}
	app := strings.HasPrefix(id, "app_") && filepath.Base(dir[0]) == id
	if !(strings.HasPrefix(id, "agent_") || strings.HasPrefix(id, "cli_") || app) {
		return "file"
	}
	if there(filepath.Join(dir[0], keyFile)) || !there(filepath.Join(dir[0], refFile)) {
		return "file"
	}
	return "enclave"
}

// there says whether a file can be read.
func there(file string) bool { _, err := os.ReadFile(file); return err == nil }

// ownKey is an identity's private key, held so that only this file can use it. One in the chip has no signer: the helper signs,
// and public is its public half, when its folder has it.
type ownKey struct {
	signer crypto.Signer
	chip   bool
	public crypto.PublicKey
}

// readKey reads the key in an identity's folder; nil when it is not there or cannot be used. One that cannot be read is as one
// that is not there. asyx may bring it to the other place between the two looks: it is there before it goes away here, so a second
// look finds it.
func readKey(dir, id string) *ownKey {
	place := keyPlace(id, dir)
	key := readKeyIn(place, dir)
	if now := keyPlace(id, dir); key == nil && now != place {
		key = readKeyIn(now, dir)
	}
	return key
}

func readKeyIn(place, dir string) *ownKey {
	if place == "enclave" {
		own := &ownKey{chip: true}
		text, _ := os.ReadFile(filepath.Join(dir, publicFile))
		if block, _ := pem.Decode(text); block != nil {
			own.public, _ = x509.ParsePKIXPublicKey(block.Bytes)
		}
		return own
	}
	text, _ := os.ReadFile(filepath.Join(dir, keyFile))
	block, _ := pem.Decode(text)
	if block == nil {
		return nil
	}
	key, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil
	}
	signer, ok := key.(crypto.Signer)
	if !ok {
		return nil
	}
	return &ownKey{signer: signer}
}

// fits says whether the key belongs to a certificate.
func (k *ownKey) fits(leaf *x509.Certificate) bool {
	var key crypto.PublicKey
	switch {
	case k.signer != nil:
		key = k.signer.Public()
	case k.public != nil:
		key = k.public
	default:
		return true // a key in the chip without its public half: the helper's TLS says whether it fits
	}
	public, comparable := key.(interface{ Equal(crypto.PublicKey) bool })
	return comparable && public.Equal(leaf.PublicKey)
}

// tlsConfig is how an identity opens its TLS connection to the broker at its endpoint.
func tlsConfig(own *identity) *tls.Config {
	certificate := &tls.Certificate{Certificate: own.chain, PrivateKey: own.key.signer, Leaf: own.leaf}
	return &tls.Config{
		ServerName: own.endpoint,
		RootCAs:    own.roots,
		NextProtos: []string{"x-amzn-mqtt-ca"},
		// not Certificates: of those Go sends none when the server names other issuers than this one's
		GetClientCertificate: func(*tls.CertificateRequestInfo) (*tls.Certificate, error) { return certificate, nil },
	}
}
