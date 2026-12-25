package agent_test

import (
	"context"
	"slices"
	"strings"
	"testing"

	"asyx.ai/agent"
	"asyx.ai/agent/agenttest"
)

// The usage goes out with a question for a token and is answered; what is sent, byte for byte, is in the shared cases.
func TestUsage(t *testing.T) {
	ctx := context.Background()
	usage := agent.Usage{Format: 1, Projects: slices.Repeat([]int{1_000_000_000}, 1000), Database: 1204}
	for _, want := range []string{"taken", "refused"} {
		s, err := agenttest.New()
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		s.RefuseUsage(want == "refused")
		c := s.Client()
		first, err := c.AgentToken(ctx, agenttest.AgentID, agent.WithUsage(usage))
		if err != nil || first.Token == "" || first.Usage != want {
			t.Fatalf("got the usage %q, %v; want %q with a token", first.Usage, err, want)
		}
		held, err := c.AgentToken(ctx, agenttest.AgentID, agent.WithUsage(usage))
		if err != nil || held.Token != first.Token || held.Usage != "" || s.Questions() != 1 {
			t.Errorf("a held token: the usage %q, %v, %d questions", held.Usage, err, s.Questions())
		}
		// nil is an Onty without a project; a call without the option is as before
		if none, err := s.Client().AgentToken(ctx, agenttest.AgentID, agent.WithUsage(agent.Usage{Format: 1})); err != nil || none.Usage != want {
			t.Errorf("no project: the usage %q, %v", none.Usage, err)
		}
		if plain, err := s.Client().AgentToken(ctx, agenttest.AgentID); err != nil || plain.Token == "" || plain.Usage != "" {
			t.Errorf("without a usage: %q, %v", plain.Usage, err)
		}
	}
}

func TestUsageOfAnotherShape(t *testing.T) {
	s, err := agenttest.New()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	c := s.Client()
	ctx := context.Background()
	refused := func() {
		t.Helper()
		for field, list := range map[string][]agent.Usage{
			"usage.format":   {{}, {Format: 2}},
			"usage.projects": {{Format: 1, Projects: []int{3, -1}}, {Format: 1, Projects: []int{1_000_000_001}}, {Format: 1, Projects: make([]int, 1001)}},
			"usage.database": {{Format: 1, Database: -1}, {Format: 1, Database: 1_000_000_001}},
		} {
			for _, usage := range list {
				if given, err := c.AgentToken(ctx, agenttest.AgentID, agent.WithUsage(usage)); err == nil || !strings.HasPrefix(err.Error(), "agent: AgentToken needs "+field+" ") || given != (agent.AgentToken{}) {
					t.Errorf("%s: got %v", field, err)
				}
			}
		}
	}
	refused()
	if s.Questions() != 0 {
		t.Errorf("%d questions went out", s.Questions())
	}
	if _, err := c.AgentToken(ctx, agenttest.AgentID); err != nil {
		t.Fatal(err)
	}
	refused() // also while a token is held
	if s.Questions() != 1 {
		t.Errorf("%d questions went out, want the one without a usage", s.Questions())
	}
}
