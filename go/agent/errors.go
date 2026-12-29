package agent

// Code says which refusal it is.
type Code string

// The codes of this half. They are those of @asyx/agent; CodeTokenRefused is the contract's own.
const (
	CodeAppNotHere      Code = "app_not_here"
	CodeAgentNotHere    Code = "agent_not_here"
	CodeKeyMissing      Code = "key_missing"
	CodeAppStopped      Code = "app_stopped"
	CodeAgentStopped    Code = "agent_stopped"
	CodeUnreachable     Code = "unreachable"
	CodeBadAnswer       Code = "bad_answer"
	CodeKeysUnreachable Code = "keys_unreachable"
	CodeTicketRefused   Code = "ticket_refused"
	CodeTokenRefused    Code = "token_refused"
	CodeNotApproved     Code = "not_approved"
	CodeAgentsOff       Code = "agents_off"
	CodeNoPlan          Code = "no_plan"
	CodeVersionTooOld   Code = "version_too_old"
	CodeRefused         Code = "refused"
	// From VisitApp: the app cannot be reached; its address shows no card of an app that accepts agents; its card names another address.
	CodeAppUnreachable Code = "app_unreachable"
	CodeNoCard         Code = "no_card"
	CodeOtherAddress   Code = "other_address"
	// The three answers when an agent's key in the Mac's chip does not work (helper.go): the chip does not answer now, the key
	// does not work on this Mac (run asyx setup), the asyx key helper is missing, does not start or is too old (install asyx again).
	CodeKeyTryAgain      Code = "key_try_again"
	CodeKeyRunSetup      Code = "key_run_setup"
	CodeKeyReinstallAsyx Code = "key_reinstall_asyx"
	// The app's folder says a form of its key that this module does not know: the program is to be built with a newer one.
	CodeModuleTooOld Code = "module_too_old"
)

// Kind is the fixed reason of a refused ticket or token.
type Kind string

// The kinds of a refused ticket or token. A program compares Kind; Message is for people.
const (
	KindNotATicket      Kind = "not_a_ticket"
	KindNotAToken       Kind = "not_a_token"
	KindKeyNotPublished Kind = "key_not_published"
	KindSignatureWrong  Kind = "signature_wrong"
	KindIssuerWrong     Kind = "issuer_wrong"
	KindNotForAPerson   Kind = "not_for_a_person"
	KindNotForAnAgent   Kind = "not_for_an_agent"
	KindOtherOnty       Kind = "other_onty"
	// The address an agent called, in its token: another one; one though the app has named none; none though the app has named one.
	KindOtherAddress    Kind = "other_address"
	KindAddressNotNamed Kind = "address_not_named"
	KindAddressMissing  Kind = "address_missing"

	KindOtherAccount     Kind = "other_account"
	KindOtherSignIn      Kind = "other_sign_in"
	KindLifeWrong        Kind = "life_wrong"
	KindFromTheFuture    Kind = "from_the_future"
	KindEnded            Kind = "ended"
	KindPersonIncomplete Kind = "person_incomplete"
)

// Error is a refusal. When Asyx itself refused, Reason is its fixed code and Message its words, both as they came.
// Kind is the fixed reason of a refused ticket or token. It is empty for every other code.
type Error struct {
	Code    Code
	Reason  string
	Message string
	Kind    Kind
	// PlanKind is the kind of plan Asyx said is missing (no_plan, no_onty_plan), as it came, for example "onty". It is empty otherwise.
	PlanKind string
}

func (e *Error) Error() string { return e.Message }

var (
	unreachable     = &Error{Code: CodeUnreachable, Message: "Asyx cannot be reached. Check the network connection and try again."}
	noAnswer        = &Error{Code: CodeUnreachable, Message: "Asyx did not answer in time. Try again."}
	noAnswerSignIn  = &Error{Code: CodeUnreachable, Message: "Asyx did not answer in time. Start the sign-in again."}
	badAnswer       = &Error{Code: CodeBadAnswer, Message: "Asyx gave an answer that does not fit the request. Try again."}
	appUnreachable  = &Error{Code: CodeAppUnreachable, Message: "This app cannot be reached, or it did not answer in time. Check its address and try again."}
	noCard          = &Error{Code: CodeNoCard, Message: "This address shows no card of an app that accepts agents, so no token was asked for."}
	otherAddress    = &Error{Code: CodeOtherAddress, Message: "The card at this address names another address, so no token was asked for."}
	keysUnreachable = &Error{Code: CodeKeysUnreachable, Message: "Asyx's public keys cannot be read now, so the ticket was not checked. Check the network connection and try again in a moment."}
)

// Asyx's reasons that are one of the codes; every other reason is CodeRefused.
var codeOf = map[string]Code{
	"agents_off":             CodeAgentsOff,
	"no_onty_plan":           CodeNoPlan,
	"no_plan":                CodeNoPlan,
	"unknown_command":        CodeVersionTooOld,
	"not_an_active_computer": CodeNotApproved,
	"identity_refused":       CodeNotApproved,
}

// refusalOf makes the error of an answer that does not say ok.
func refusalOf(data map[string]any) *Error {
	reason, _ := data["error"].(string)
	message, _ := data["message"].(string)
	if message == "" {
		message = "Asyx refused the request."
		if reason != "" {
			message = "Asyx refused the request (" + reason + ")."
		}
	}
	code, known := codeOf[reason]
	if !known {
		code = CodeRefused
	}
	planKind, _ := data["kind"].(string)
	if reason != "no_plan" && reason != "no_onty_plan" {
		planKind = ""
	}
	return &Error{Code: code, Reason: reason, Message: message, PlanKind: planKind}
}
