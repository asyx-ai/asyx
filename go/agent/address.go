package agent

import (
	"regexp"
	"strconv"
	"strings"
)

// What an app's address is, and when two are the same. The rule is written once, in packages/agent-contract (section 8), with its cases
// (cases/addresses.json); @asyx/agent and Asyx keep the same one. It reads the text itself, and what it does not know is no address: a
// parser that forgives would find another host in it than the one the request goes to.
var (
	addressForm = regexp.MustCompile(`^([Hh][Tt][Tt][Pp][Ss]?)://(\[::1\]|[A-Za-z0-9._-]+)(?::([1-9][0-9]{0,4}))?(?:[/?#][!-\[\]-~]*)?$`) // (?i) would take the Kelvin sign for a k
	hostName    = regexp.MustCompile(`^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)*[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$`)
	hostIPv4    = regexp.MustCompile(`^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$`)
	hostHere    = regexp.MustCompile(`^(?:\[::1\]|127\.0\.0\.1|(?:.*\.)?localhost)$`)
)

const addressMost = 2048 // characters

// place is an address, taken apart. The zero value is none.
type place struct {
	scheme, host string // the host with its port, when that is not the usual one
}

func (p place) String() string {
	if p == (place{}) {
		return ""
	}
	return p.scheme + "://" + p.host
}

// placeOf reads an address in its one form: https, or http on this computer itself.
func placeOf(text string) place {
	if len(text) > addressMost {
		return place{}
	}
	m := addressForm.FindStringSubmatch(text)
	if m == nil {
		return place{}
	}
	scheme, host, port := strings.ToLower(m[1]), strings.ToLower(m[2]), m[3]
	number, _ := strconv.Atoi(port)
	name := host == "[::1]" || hostIPv4.MatchString(host) || len(host) <= 253 && hostName.MatchString(host)
	if number > 65535 || !name || scheme == "http" && !hostHere.MatchString(host) {
		return place{}
	}
	if port != "" && !(scheme == "https" && port == "443" || scheme == "http" && port == "80") {
		host += ":" + port
	}
	return place{scheme, host}
}
