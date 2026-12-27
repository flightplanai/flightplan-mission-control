"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  formatWhen,
  hostingApi,
  type HostingInstance,
  type HostingProduct,
} from "@/lib/integrations";
import {
  Alert,
  IconBox,
  IconRefresh,
  IconServer,
  IconSpinner,
  btnGhostCls,
  cn,
  statusTone,
} from "./ui";

function errText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return typeof err === "string" && err ? err : "Request failed.";
}

function productLabel(product: HostingProduct): string {
  const name = product.name || product.slug || product.id;
  return typeof name === "string" && name ? name : "Product";
}

function instanceLabel(instance: HostingInstance): string {
  const name = instance.name || instance.product_name || instance.id;
  return typeof name === "string" && name ? name : instance.id;
}

function instanceUrl(instance: HostingInstance): string | null {
  for (const candidate of [instance.url, instance.endpoint_url]) {
    if (typeof candidate === "string" && /^https?:\/\//i.test(candidate)) return candidate;
  }
  return null;
}

function StatusChip({ status }: { status: string | undefined | null }) {
  if (!status) return null;
  const normalized = String(status).toLowerCase();
  const tone =
    normalized === "running" || normalized === "active" || normalized === "ready" || normalized === "ok"
      ? "ok"
      : normalized === "error" || normalized === "failed"
        ? "error"
        : "disabled";
  const palette = statusTone(tone);
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", palette.box)}>
      {status}
    </span>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return (
    <li className="px-3 py-4 text-center text-sm text-muted">{children}</li>
  );
}

/**
 * Read-only products and instances views backed by the local driver endpoints
 * `GET /api/mc/hosting/products` and `GET /api/mc/hosting/instances`.
 */
export default function HostingPanel({ driver, enabled }: { driver: string; enabled: boolean }) {
  const [products, setProducts] = useState<HostingProduct[] | null>(null);
  const [instances, setInstances] = useState<HostingInstance[] | null>(null);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [instancesError, setInstancesError] = useState<string | null>(null);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [loadingInstances, setLoadingInstances] = useState(false);

  const loadProducts = useCallback(async () => {
    setLoadingProducts(true);
    setProductsError(null);
    try {
      setProducts(await hostingApi.products("hosting"));
    } catch (err) {
      setProducts(null);
      setProductsError(errText(err));
    } finally {
      setLoadingProducts(false);
    }
  }, []);

  const loadInstances = useCallback(async () => {
    setLoadingInstances(true);
    setInstancesError(null);
    try {
      setInstances(await hostingApi.instances("hosting"));
    } catch (err) {
      setInstances(null);
      setInstancesError(errText(err));
    } finally {
      setLoadingInstances(false);
    }
  }, []);

  const loadAll = useCallback(() => {
    void loadProducts();
    void loadInstances();
  }, [loadProducts, loadInstances]);

  const isLocal = driver === "local_docker";

  useEffect(() => {
    if (enabled && isLocal) {
      loadAll();
    } else if (!enabled) {
      setProducts(null);
      setInstances(null);
      setProductsError(null);
      setInstancesError(null);
    }
  }, [enabled, isLocal, loadAll]);

  const anyLoading = loadingProducts || loadingInstances;

  return (
    <section
      aria-labelledby="hosting-catalog-heading"
      data-testid="hosting-panel"
      className="mt-5 border-t border-white/10 pt-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="hosting-catalog-heading" className="flex items-center gap-2 text-sm font-semibold text-ink">
            <IconBox className="h-4 w-4 text-muted" />
            Products &amp; instances
          </h3>
          <p className="mt-1 text-xs text-muted">
            {isLocal
              ? "Read-only view of the local Docker driver catalog and running instances."
              : "The FlightPlan driver manages deployments in your FlightPlan account. The views below query this integration's configured hosting driver."}
          </p>
        </div>
        <button
          type="button"
          className={btnGhostCls}
          onClick={loadAll}
          disabled={anyLoading}
          data-testid="hosting-refresh"
        >
          <IconRefresh className={cn("h-4 w-4", anyLoading && "animate-spin motion-reduce:animate-none")} />
          Refresh
        </button>
      </div>

      {!enabled ? (
        <p className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-3 text-sm text-ink/80">
          Enable and save this integration to load products and instances.
        </p>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div data-testid="hosting-products">
            <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
              <IconBox className="h-3.5 w-3.5" />
              Products
              {products ? (
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-muted">
                  {products.length}
                </span>
              ) : null}
            </h4>
            {productsError ? (
              <Alert tone="error" testId="hosting-products-error">
                {productsError}
                <button
                  type="button"
                  className="ml-2 underline underline-offset-2 hover:text-white"
                  onClick={() => void loadProducts()}
                >
                  Retry
                </button>
              </Alert>
            ) : (
              <ul className="divide-y divide-white/10 overflow-hidden rounded-lg border border-white/10 bg-bg/40">
                {loadingProducts && !products ? (
                  <EmptyRow>
                    <span className="inline-flex items-center gap-2">
                      <IconSpinner /> Loading products…
                    </span>
                  </EmptyRow>
                ) : products && products.length > 0 ? (
                  products.map((product, index) => {
                    const label = productLabel(product);
                    const description =
                      typeof product.description === "string" && product.description
                        ? product.description
                        : typeof product.tagline === "string"
                          ? product.tagline
                          : null;
                    return (
                      <li key={String(product.id ?? product.slug ?? index)} className="px-3 py-2.5" data-testid="hosting-product-row">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-ink">{label}</span>
                          <StatusChip status={typeof product.status === "string" ? product.status : null} />
                        </div>
                        {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
                        {typeof product.slug === "string" && product.slug ? (
                          <p className="mt-0.5 font-mono text-[11px] text-faint">{product.slug}</p>
                        ) : null}
                      </li>
                    );
                  })
                ) : (
                  <EmptyRow>No products available from this driver.</EmptyRow>
                )}
              </ul>
            )}
          </div>

          <div data-testid="hosting-instances">
            <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
              <IconServer className="h-3.5 w-3.5" />
              Instances
              {instances ? (
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-muted">
                  {instances.length}
                </span>
              ) : null}
            </h4>
            {instancesError ? (
              <Alert tone="error" testId="hosting-instances-error">
                {instancesError}
                <button
                  type="button"
                  className="ml-2 underline underline-offset-2 hover:text-white"
                  onClick={() => void loadInstances()}
                >
                  Retry
                </button>
              </Alert>
            ) : (
              <ul className="divide-y divide-white/10 overflow-hidden rounded-lg border border-white/10 bg-bg/40">
                {loadingInstances && !instances ? (
                  <EmptyRow>
                    <span className="inline-flex items-center gap-2">
                      <IconSpinner /> Loading instances…
                    </span>
                  </EmptyRow>
                ) : instances && instances.length > 0 ? (
                  instances.map((instance) => {
                    const url = instanceUrl(instance);
                    return (
                      <li key={instance.id} className="px-3 py-2.5" data-testid="hosting-instance-row">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-ink">{instanceLabel(instance)}</span>
                          <StatusChip status={typeof instance.status === "string" ? instance.status : null} />
                        </div>
                        <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                          {instance.product_name ? <span>{instance.product_name}</span> : null}
                          {instance.created_at ? <span>Created {formatWhen(instance.created_at)}</span> : null}
                        </p>
                        {url ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="mt-0.5 inline-block max-w-full truncate font-mono text-[11px] text-violet-300 hover:text-violet-200 hover:underline"
                          >
                            {url}
                          </a>
                        ) : null}
                      </li>
                    );
                  })
                ) : (
                  <EmptyRow>No instances yet.</EmptyRow>
                )}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
