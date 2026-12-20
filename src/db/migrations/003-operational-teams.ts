export const migration003 = `
  UPDATE teams SET name = 'Moveworks', org_scope_id = NULL WHERE id = 'fixture-team-dispatch';
  UPDATE teams SET name = 'Core', org_scope_id = NULL WHERE id = 'fixture-team-observatory';
  INSERT INTO teams(id, name) VALUES ('team-ai-foundry', 'AI Foundry');
  UPDATE people SET team_id = 'team-ai-foundry', practice = NULL
    WHERE id IN ('practice-foundry-ams', 'practice-foundry-international');
  UPDATE people SET team_id = 'fixture-team-observatory', practice = NULL
    WHERE id IN ('practice-core-ams', 'practice-core-international');
  UPDATE people SET team_id = 'fixture-team-dispatch'
    WHERE id = 'fixture-se-observatory' AND EXISTS
      (SELECT 1 FROM workspace_state WHERE source_mode = 'hybrid');
`;
