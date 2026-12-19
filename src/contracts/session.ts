export type PersonaRole = "se" | "manager" | "executive" | "admin";

export type PersonaSummary = {
  id: string;
  label: string;
  role: PersonaRole;
};

export type PersonaSession = {
  persona: PersonaSummary | null;
  capabilities: {
    administration: boolean;
    teamWorkspace: boolean;
  };
};
