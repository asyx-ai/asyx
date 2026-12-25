// Package mqtt has the few pieces of MQTT 3.1.1 that one question needs.
package mqtt

import (
	"bufio"
	"encoding/binary"
	"errors"
	"io"
)

// The first byte of each packet that is sent or received here.
const (
	Connect    = 0x10
	ConnAck    = 0x20
	Publish    = 0x30 // QoS 1 adds 2
	PubAck     = 0x40
	Subscribe  = 0x82
	SubAck     = 0x90
	Disconnect = 0xe0
)

// ErrNotMQTT is the error for bytes that are no packet.
var ErrNotMQTT = errors.New("not MQTT")

const most = 1 << 20 // AWS takes and sends at most 128 KB

// Packet joins the parts of a packet.
func Packet(first byte, parts ...[]byte) []byte {
	var body []byte
	for _, p := range parts {
		body = append(body, p...)
	}
	return append(binary.AppendUvarint([]byte{first}, uint64(len(body))), body...)
}

// Text is a text with its length before it.
func Text(s string) []byte { return append(Number(len(s)), s...) }

// Number is a number of two bytes.
func Number(n int) []byte { return binary.BigEndian.AppendUint16(nil, uint16(n)) }

// Read reads one packet.
func Read(r *bufio.Reader) (first byte, body []byte, err error) {
	if first, err = r.ReadByte(); err != nil {
		return 0, nil, err
	}
	length, err := binary.ReadUvarint(r)
	if err != nil {
		return 0, nil, err
	}
	if length > most {
		return 0, nil, ErrNotMQTT
	}
	body = make([]byte, length)
	_, err = io.ReadFull(r, body)
	return first, body, err
}

// Message takes a PUBLISH apart; id is nil with QoS 0.
func Message(first byte, body []byte) (topic string, id, payload []byte, err error) {
	if len(body) < 2 {
		return "", nil, nil, ErrNotMQTT
	}
	end := 2 + int(binary.BigEndian.Uint16(body))
	after := end
	if first&0x06 != 0 {
		after += 2
	}
	if len(body) < after {
		return "", nil, nil, ErrNotMQTT
	}
	return string(body[2:end]), body[end:after], body[after:], nil
}
