"use client";

import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import {
  formatWhen,
  hostingApi,
  type CreateInstanceInput,
  type HostingInstance,
  type HostingProduct,
} from "@/lib/integrations";
import {
  Alert,
  IconPlus,
  IconRefresh,
  IconServer,
  IconSpinner,
  IconTrash,
  btnDangerCls,
  btnGhostCls,
  btnPrimaryCls,
  btnSecondaryCls,
  cn,
  inputCls,
  selectCls,
} from "./ui";

function errText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return typeof err === "string" && err ? err : "Request failed.";
}

function productOptionValue(product: HostingProduct): string {
  if (typeof product.id === "string" && product.id) return product.id;
  if (typeof product.slug === "string" && product.slug) return product.slug;
  if (typeof product.name === "string" && product.name) return product.name;
  return "";
}

function productOptionLabel(product: HostingProduct): string {
  const name = product.name || product.slug || product.id || "Product";
  return String(name);
}

function instanceLabel(instance: HostingInstance): string {
  const name = instance.name || instance.product_name || instance.id;
  return typeof name === "string" && name ? name : instance.id;
}

function instanceStatus(instance: HostingInstance): string | null {
  return typeof instance.status === "string" && instance.status ? instance.status : null;
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <li className="px-3 py-5 text-center text-sm text-muted">{children}</li>;
}

/**
 * Create and delete agentic hosting instances through
 * `GET|POST /api/mc/hosting/instances` and `DELETE /api/mc/hosting/instances/{id}`.
 */
export default function AgenticHostingPanel({
  driver,
  enabled,
  maxAgents,
}: {
  driver: string;
  enabled: boolean;
  maxAgents?: number | null;
}) {
  const [instances, setInstances] = useState<HostingInstance[] | null>(null);
  const [products, setProducts] = useState<HostingProduct[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [productId, setProductId] = useState("");
  const [image, setImage] = useState("");
  const nameId = useId();
  const productSelId = useId();
  const imageId = useId();

  const isLocal = driver === "local_docker";

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await hostingApi.instances("agentic_hosting");
      setInstances(items);
    } catch (err) {
      setInstances(null);
      setError(errText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadProducts = useCallback(async () => {
    try {
      const items = await hostingApi.products("agentic_hosting");
      setProducts(items);
    } catch {
      // Products are optional: the create form falls back to a free-text image.
      setProducts([]);
    }
  }, []);

  useEffect(() => {
    if (enabled && isLocal) {
      void load();
      void loadProducts();
    } else if (!enabled) {
      setInstances(null);
      setError(null);
      setNotice(null);
    }
  }, [enabled, isLocal, load, loadProducts]);

  const onCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const body: CreateInstanceInput = {};
    const trimmedName = name.trim();
    if (trimmedName) body.name = trimmedName;
    if (productId) {
      body.product_id = productId;
    } else {
      const trimmedImage = image.trim();
      if (!trimmedImage) {
        setError("Choose a product or enter an image reference before creating an instance.");
        return;
      }
      body.image = trimmedImage;
    }

    setCreating(true);
    try {
      const created = await hostingApi.createInstance(body, "agentic_hosting");
      const createdName = created && typeof created.name === "string" && created.name ? created.name : trimmedName;
      setNotice(createdName ? `Created instance “${createdName}”.` : "Instance created.");
      setName("");
      setImage("");
      await load();
    } catch (err) {
      setError(errText(err));
    } finally {
      setCreating(false);
    }
  };

  const onDelete = async (instance: HostingInstance) => {
    setBusyId(instance.id);
    setError(null);
    setNotice(null);
    try {
      await hostingApi.deleteInstance(instance.id, "agentic_hosting");
      setConfirmId(null);
      setNotice(`Deleted instance “${instanceLabel(instance)}”.`);
      await load();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusyId(null);
    }
  };

  const usingCatalog = products.length > 0;
  const count = instances ? instances.length : null;

  return (
    <section
      aria-labelledby="agentic-instances-heading"
      data-testid="agentic-panel"
      className="mt-5 border-t border-white/10 pt-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="agentic-instances-heading" className="flex items-center gap-2 text-sm font-semibold text-ink">
            <IconServer className="h-4 w-4 text-muted" />
            Agent instances
            {count !== null ? (
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-muted">
                {count}
                {typeof maxAgents === "number" && maxAgents > 0 ? ` / ${maxAgents}` : ""}
              </span>
            ) : null}
          </h3>
          <p className="mt-1 text-xs text-muted">
            {isLocal
              ? "Create and remove agent containers on the local Docker driver. Requires a running Docker daemon."
              : "The FlightPlan driver provisions agent instances through your FlightPlan account."}
            {typeof maxAgents === "number" && maxAgents > 0
              ? ` Maximum concurrent agents is set to ${maxAgents}.`
              : ""}
          </p>
        </div>
        <button
          type="button"
          className={btnGhostCls}
          onClick={() => {
            void load();
            void loadProducts();
          }}
          disabled={loading || creating}
          data-testid="agentic-refresh"
        >
          <IconRefresh className={cn("h-4 w-4", loading && "animate-spin motion-reduce:animate-none")} />
          Refresh
        </button>
      </div>

      {error ? (
        <div className="mt-3">
          <Alert tone="error" testId="agentic-error">
            {error}
          </Alert>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="mt-3 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">
          {notice}
        </p>
      ) : null}

      {!enabled ? (
        <p className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-3 text-sm text-ink/80">
          Enable and save this integration to manage agent instances.
        </p>
      ) : (
        <>
          <form
            onSubmit={(e) => void onCreate(e)}
            className="mt-4 rounded-lg border border-white/10 bg-white/[0.02] p-3"
            data-testid="agentic-create-form"
          >
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Create instance</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={nameId} className="mb-1 block text-xs font-medium text-ink/80">
                  Name
                </label>
                <input
                  id={nameId}
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="research-agent-1"
                  className={inputCls}
                  data-testid="agentic-instance-name"
                  disabled={creating}
                />
              </div>
              {usingCatalog ? (
                <div>
                  <label htmlFor={productSelId} className="mb-1 block text-xs font-medium text-ink/80">
                    Product
                  </label>
                  <select
                    id={productSelId}
                    value={productId}
                    onChange={(e) => setProductId(e.target.value)}
                    className={selectCls}
                    data-testid="agentic-instance-product"
                    disabled={creating}
                  >
                    <option value="">Select a product…</option>
                    {products.map((product, index) => {
                      const value = productOptionValue(product);
                      if (!value) return null;
                      return (
                        <option key={`${value}-${index}`} value={value}>
                          {productOptionLabel(product)}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : (
                <div>
                  <label htmlFor={imageId} className="mb-1 block text-xs font-medium text-ink/80">
                    Image
                  </label>
                  <input
                    id={imageId}
                    type="text"
                    value={image}
                    onChange={(e) => setImage(e.target.value)}
                    placeholder="ghcr.io/example/agent:latest"
                    className={inputCls}
                    data-testid="agentic-instance-image"
                    disabled={creating}
                  />
                </div>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className={btnPrimaryCls}
                disabled={creating || (usingCatalog ? !productId : !image.trim())}
                data-testid="agentic-instance-create"
              >
                {creating ? <IconSpinner /> : <IconPlus className="h-4 w-4" />}
                {creating ? "Creating…" : "Create instance"}
              </button>
              {usingCatalog ? (
                <span className="text-xs text-muted">
                  Or refresh to load the current product catalog.
                </span>
              ) : null}
            </div>
          </form>

          <div className="mt-4">
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Existing instances</h4>
            <ul
              className="divide-y divide-white/10 overflow-hidden rounded-lg border border-white/10 bg-bg/40"
              data-testid="agentic-instances"
            >
              {loading && !instances ? (
                <EmptyRow>
                  <span className="inline-flex items-center gap-2">
                    <IconSpinner /> Loading instances…
                  </span>
                </EmptyRow>
              ) : instances && instances.length > 0 ? (
                instances.map((instance) => {
                  const label = instanceLabel(instance);
                  const status = instanceStatus(instance);
                  const busy = busyId === instance.id;
                  const confirming = confirmId === instance.id;
                  return (
                    <li
                      key={instance.id}
                      data-testid="agentic-instance-row"
                      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-ink/80">
                        <IconServer className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1 basis-40">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-medium text-ink" title={label}>
                            {label}
                          </p>
                          {status ? (
                            <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-ink/80">
                              {status}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                          <span className="font-mono text-[11px] text-faint">{instance.id}</span>
                          {instance.product_name ? <span>{instance.product_name}</span> : null}
                          {instance.created_at ? <span>Created {formatWhen(instance.created_at)}</span> : null}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {confirming ? (
                          <>
                            <span className="text-xs text-rose-200">Delete this instance?</span>
                            <button
                              type="button"
                              className={btnDangerCls}
                              onClick={() => void onDelete(instance)}
                              disabled={busy}
                              data-testid="agentic-instance-delete-confirm"
                            >
                              {busy ? <IconSpinner /> : <IconTrash className="h-4 w-4" />}
                              Confirm
                            </button>
                            <button
                              type="button"
                              className={btnGhostCls}
                              onClick={() => setConfirmId(null)}
                              disabled={busy}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className={cn(btnSecondaryCls, "border-rose-400/30 text-rose-200 hover:bg-rose-500/10")}
                            onClick={() => setConfirmId(instance.id)}
                            disabled={busy}
                            data-testid="agentic-instance-delete"
                            aria-label={`Delete ${label}`}
                          >
                            <IconTrash className="h-4 w-4" />
                            Delete
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })
              ) : (
                <EmptyRow>No agent instances yet. Create one above.</EmptyRow>
              )}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
