import type { IntegrationType } from "@/lib/integrations";

export type FieldKind = "text" | "url" | "password" | "select" | "number";

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldSpec {
  name: string;
  label: string;
  kind: FieldKind;
  /** Write-only secret: never rendered with the stored value. */
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
  help?: string;
  options?: FieldOption[];
  defaultValue?: string;
  /** Used by number inputs. */
  min?: number;
  max?: number;
  /** Hide unless another field currently has one of the listed values. */
  showWhen?: { field: string; equals: string[] };
}

export interface IntegrationMeta {
  type: IntegrationType;
  label: string;
  shortLabel: string;
  /** "connected" = optional FlightPlan cloud link, "local" = runs on your machine, "either" = both. */
  mode: "connected" | "local" | "either";
  description: string;
  /** Extra note rendered above the action row. */
  note?: string;
  fields: FieldSpec[];
}

export const INTEGRATION_META: Record<IntegrationType, IntegrationMeta> = {
  flightplan: {
    type: "flightplan",
    label: "FlightPlan account & model routing",
    shortLabel: "FlightPlan",
    mode: "connected",
    description:
      "Optionally route model inference through your FlightPlan account. When disabled, Mission Control uses only your local configuration.",
    note: "The inference API key is required for routing. Account and agent tokens are optional and only needed for account-scoped or agent-scoped features.",
    fields: [
      {
        name: "base_url",
        label: "Base URL",
        kind: "url",
        placeholder: "https://flightplan.ai",
        defaultValue: "https://flightplan.ai",
        help: "Defaults to https://flightplan.ai. Point this at a self-hosted or staging FlightPlan-compatible gateway if needed.",
      },
      {
        name: "api_key",
        label: "Inference API key",
        kind: "password",
        secret: true,
        placeholder: "fp_...",
        help: "Model routing / inference key. Stored write-only and never returned by the API.",
      },
      {
        name: "account_token",
        label: "Account token",
        kind: "password",
        secret: true,
        optional: true,
        placeholder: "Optional account token",
        help: "Optional. Used for account-level operations. Leave blank to keep the stored token.",
      },
      {
        name: "default_model",
        label: "Default model",
        kind: "text",
        optional: true,
        placeholder: "flightplan/router-default",
        help: "Model id used when a project, agent or task does not specify one.",
      },
      {
        name: "agent_token",
        label: "Agent token",
        kind: "password",
        secret: true,
        optional: true,
        placeholder: "Optional agent token",
        help: "Optional. Used when agents call FlightPlan on your behalf. Leave blank to keep the stored token.",
      },
    ],
  },

  local_models: {
    type: "local_models",
    label: "Local models",
    shortLabel: "Local models",
    mode: "local",
    description:
      "Connect an OpenAI-compatible server or Ollama running on your machine or network. No cloud account required.",
    fields: [
      {
        name: "provider",
        label: "Provider",
        kind: "select",
        defaultValue: "openai_compatible",
        options: [
          { value: "openai_compatible", label: "OpenAI-compatible" },
          { value: "ollama", label: "Ollama" },
        ],
        help: "Provider label reported in connection checks. Point Base URL at the server's OpenAI-compatible endpoint (for Ollama include /v1 unless probing root /models).",
      },
      {
        name: "base_url",
        label: "Base URL",
        kind: "url",
        placeholder: "http://host.docker.internal:11434/v1",
        help: "From inside Docker use host.docker.internal to reach a model server on your host.",
      },
      {
        name: "api_key",
        label: "API key",
        kind: "password",
        secret: true,
        optional: true,
        placeholder: "Optional API key",
        help: "Optional. Most local servers accept any value or none. Leave blank to keep the stored key.",
      },
      {
        name: "default_model",
        label: "Default model",
        kind: "text",
        optional: true,
        placeholder: "llama3.1:8b",
        help: "Model name passed to the local server when none is specified.",
      },
    ],
  },

  s3: {
    type: "s3",
    label: "Artifact storage (S3-compatible)",
    shortLabel: "Storage",
    mode: "either",
    description:
      "Store task artifacts and files. Use the built-in local driver, MinIO, or any S3-compatible bucket (including a FlightPlan S3-compatible endpoint).",
    note: "The local driver stores files under FMC_DATA_DIR/files and needs no external service. Remote drivers (minio, s3_compatible, flightplan) all require an S3 endpoint, bucket and access/secret keys.",
    fields: [
      {
        name: "driver",
        label: "Driver",
        kind: "select",
        defaultValue: "local",
        options: [
          { value: "local", label: "Local filesystem" },
          { value: "minio", label: "MinIO" },
          { value: "s3_compatible", label: "S3-compatible" },
          { value: "flightplan", label: "FlightPlan S3" },
        ],
        help: "Local keeps artifacts on this machine. MinIO / S3-compatible use the endpoint and credentials below.",
      },
      {
        name: "endpoint",
        label: "Endpoint",
        kind: "url",
        optional: true,
        placeholder: "http://localhost:9000",
        help: "Required for MinIO, S3-compatible and FlightPlan S3 drivers. Ignored by the local driver.",
        showWhen: { field: "driver", equals: ["minio", "s3_compatible", "flightplan"] },
      },
      {
        name: "region",
        label: "Region",
        kind: "text",
        optional: true,
        placeholder: "us-east-1",
        showWhen: { field: "driver", equals: ["minio", "s3_compatible", "flightplan"] },
      },
      {
        name: "bucket",
        label: "Bucket",
        kind: "text",
        optional: true,
        placeholder: "mission-control",
        help: "Bucket name. Required for remote drivers; optional for the local driver.",
        showWhen: { field: "driver", equals: ["minio", "s3_compatible", "flightplan"] },
      },
      {
        name: "access_key",
        label: "Access key",
        kind: "password",
        secret: true,
        optional: true,
        placeholder: "Access key id",
        help: "Stored write-only. Required for remote drivers. Leave blank to keep the stored key.",
        showWhen: { field: "driver", equals: ["minio", "s3_compatible", "flightplan"] },
      },
      {
        name: "secret_key",
        label: "Secret key",
        kind: "password",
        secret: true,
        optional: true,
        placeholder: "Secret access key",
        help: "Stored write-only. Required for remote drivers. Leave blank to keep the stored key.",
        showWhen: { field: "driver", equals: ["minio", "s3_compatible", "flightplan"] },
      },
      {
        name: "prefix",
        label: "Key prefix",
        kind: "text",
        optional: true,
        placeholder: "artifacts/",
        help: "Optional prefix applied to every object key.",
      },
    ],
  },

  hosting: {
    type: "hosting",
    label: "Hosting",
    shortLabel: "Hosting",
    mode: "either",
    description:
      "Choose how Mission Control deploys and inspects hosted workloads: the local Docker driver or your FlightPlan account.",
    fields: [
      {
        name: "driver",
        label: "Driver",
        kind: "select",
        defaultValue: "local_docker",
        options: [
          { value: "local_docker", label: "Local Docker" },
          { value: "flightplan", label: "FlightPlan" },
        ],
        help: "Local Docker uses the Docker daemon on this machine. FlightPlan forwards hosting operations to your account.",
      },
      {
        name: "flightplan_base_url",
        label: "FlightPlan base URL",
        kind: "url",
        optional: true,
        placeholder: "https://flightplan.ai",
        help: "Used when the driver is FlightPlan. Defaults to https://flightplan.ai.",
        showWhen: { field: "driver", equals: ["flightplan"] },
      },
      {
        name: "flightplan_token",
        label: "FlightPlan token",
        kind: "password",
        secret: true,
        optional: true,
        placeholder: "Token for the FlightPlan hosting API",
        help: "Stored write-only. Leave blank to keep the stored token.",
        showWhen: { field: "driver", equals: ["flightplan"] },
      },
      {
        name: "default_image",
        label: "Default image",
        kind: "text",
        optional: true,
        placeholder: "ghcr.io/example/agent:latest",
        help: "Optional image used when a deployment does not name one.",
      },
    ],
  },

  agentic_hosting: {
    type: "agentic_hosting",
    label: "Agentic hosting",
    shortLabel: "Agent hosting",
    mode: "either",
    description:
      "Run hosted agent instances on local Docker or via FlightPlan, with a cap on how many can run at once.",
    fields: [
      {
        name: "driver",
        label: "Driver",
        kind: "select",
        defaultValue: "local_docker",
        options: [
          { value: "local_docker", label: "Local Docker" },
          { value: "flightplan", label: "FlightPlan" },
        ],
        help: "Local Docker runs agent containers on this machine. FlightPlan provisions them through your account.",
      },
      {
        name: "flightplan_base_url",
        label: "FlightPlan base URL",
        kind: "url",
        optional: true,
        placeholder: "https://flightplan.ai",
        showWhen: { field: "driver", equals: ["flightplan"] },
      },
      {
        name: "flightplan_token",
        label: "FlightPlan token",
        kind: "password",
        secret: true,
        optional: true,
        placeholder: "Token for the FlightPlan agentic hosting API",
        help: "Stored write-only. Leave blank to keep the stored token.",
        showWhen: { field: "driver", equals: ["flightplan"] },
      },
      {
        name: "max_agents",
        label: "Maximum concurrent agents",
        kind: "number",
        optional: true,
        placeholder: "4",
        min: 1,
        max: 100,
        help: "Upper bound on concurrently running local agent instances. Defaults to 4.",
      },
    ],
  },
};

export const INTEGRATION_ORDER: IntegrationType[] = [
  "flightplan",
  "local_models",
  "s3",
  "hosting",
  "agentic_hosting",
];

export const STATUS_LABELS: Record<string, string> = {
  ok: "Connected",
  error: "Error",
  unconfigured: "Not configured",
  disabled: "Disabled",
};
