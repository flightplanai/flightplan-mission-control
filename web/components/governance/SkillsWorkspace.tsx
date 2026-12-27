"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/components/AppShell";
import { cx, errorMessage, shortId } from "@/lib/format";
import {
  governanceApi,
  reviewStateLabel,
  reviewStateTone,
  severityTone,
  shippingGateHint,
  type SkillDecisionKind,
  type SkillPackageDetail,
  type SkillPackageListItem,
  type SkillVersionDetail,
} from "@/lib/governance";
import type { Agent } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";

const KEBAB_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

export function SkillsWorkspace() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const prefix = useId().replace(/:/g, "");

  const [packages, setPackages] = useState<SkillPackageListItem[]>([]);
  const [totalPackages, setTotalPackages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillPackageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [versionDetail, setVersionDetail] = useState<SkillVersionDetail | null>(null);

  const [agents, setAgents] = useState<Agent[]>([]);
  const [assignAgentId, setAssignAgentId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const detailReqRef = useRef(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Decision modal (approve / reject)
  const [decisionModal, setDecisionModal] = useState<"approve" | "reject" | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  // New skill modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newVer, setNewVer] = useState("1.0.0");
  const [newBody, setNewBody] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  // New version modal
  const [versionOpen, setVersionOpen] = useState(false);
  const [addVer, setAddVer] = useState("");
  const [addBody, setAddBody] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);

  const loadPackages = useCallback(
    async (keepSelection = true) => {
      setError(null);
      try {
        const res = await governanceApi.skills.list({ query: query || undefined, limit: 200 });
        setPackages(res.items);
        setTotalPackages(res.total);
        setSelectedId((prev) => {
          if (keepSelection && prev && res.items.some((p) => p.id === prev)) return prev;
          return res.items[0]?.id ?? null;
        });
      } catch (err) {
        setError(errorMessage(err, "Could not load skills."));
      } finally {
        setLoading(false);
      }
    },
    [query],
  );

  useEffect(() => {
    setLoading(true);
    const timer = window.setTimeout(() => void loadPackages(false), 180);
    return () => window.clearTimeout(timer);
  }, [loadPackages]);

  useEffect(() => {
    void api.agents
      .list()
      .then((res) => {
        setAgents(res.items);
        setAssignAgentId((prev) => prev || res.items[0]?.id || "");
      })
      .catch(() => undefined);
  }, []);

  const loadPackageDetail = useCallback(async (pkgId: string, preferredVersionId?: string | null) => {
    const req = ++detailReqRef.current;
    setDetailLoading(true);
    try {
      const d = await governanceApi.skills.get(pkgId);
      if (req !== detailReqRef.current) return;
      setDetail(d);
      const nextVersionId =
        (preferredVersionId && d.versions.some((v) => v.id === preferredVersionId) && preferredVersionId) ||
        d.published_version?.id ||
        d.versions[0]?.id ||
        null;
      setSelectedVersionId(nextVersionId);
      if (nextVersionId) {
        const vd = await governanceApi.skills.getVersion(nextVersionId);
        if (req !== detailReqRef.current) return;
        setVersionDetail(vd);
      } else {
        setVersionDetail(null);
      }
    } catch (err) {
      if (req !== detailReqRef.current) return;
      setActionError(errorMessage(err, "Could not load skill package."));
      setDetail(null);
      setVersionDetail(null);
    } finally {
      if (req === detailReqRef.current) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    setActionError(null);
    if (selectedId) void loadPackageDetail(selectedId);
    else {
      setDetail(null);
      setVersionDetail(null);
    }
  }, [selectedId, loadPackageDetail]);

  const onSelectVersion = async (versionId: string) => {
    const req = ++detailReqRef.current;
    setSelectedVersionId(versionId);
    setActionError(null);
    try {
      const vd = await governanceApi.skills.getVersion(versionId);
      if (req !== detailReqRef.current) return;
      setVersionDetail(vd);
    } catch (err) {
      setActionError(errorMessage(err, "Could not load version."));
    }
  };

  const refreshCurrent = async (preferredVersionId?: string | null) => {
    await Promise.all([
      loadPackages(true),
      selectedId ? loadPackageDetail(selectedId, preferredVersionId ?? versionDetail?.id) : Promise.resolve(),
    ]);
  };

  const runDecision = async (decision: SkillDecisionKind, note?: string) => {
    if (busy || !versionDetail || versionDetail.id !== selectedVersionId) return;
    setBusy(decision);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await governanceApi.skills.decide(versionDetail.id, decision, note);
      setVersionDetail(updated);
      setNotice(
        decision === "publish"
          ? `Published ${updated.name} ${updated.version}.`
          : decision === "unpublish"
            ? `Unpublished ${updated.name} ${updated.version}.`
            : decision === "reject"
              ? `Rejected ${updated.name} ${updated.version} — rejected content cannot ship.`
              : `Approved ${updated.name} ${updated.version}${updated.privileged_override ? " with a privileged warning override" : ""}.`,
      );
      await refreshCurrent(updated.id);
    } catch (err) {
      setActionError(errorMessage(err, `Could not ${decision} skill version.`));
    } finally {
      setBusy(null);
    }
  };

  const runReview = async () => {
    if (busy || !versionDetail || versionDetail.id !== selectedVersionId) return;
    setBusy("review");
    setActionError(null);
    setNotice(null);
    try {
      const updated = await governanceApi.skills.review(versionDetail.id);
      setVersionDetail(updated);
      setNotice(`Review complete: ${reviewStateLabel(updated.review_state)}.`);
      await refreshCurrent(updated.id);
    } catch (err) {
      setActionError(errorMessage(err, "Could not run review."));
    } finally {
      setBusy(null);
    }
  };

  const submitCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setCreateError(null);
    if (!KEBAB_RE.test(newName.trim())) {
      setCreateError("Use a kebab-case name: 2–64 characters, lowercase letters, digits and hyphens (e.g. deploy-check).");
      return;
    }
    if (!newBody.trim()) {
      setCreateError("Enter SKILL.md content for the initial version.");
      return;
    }
    setBusy("create");
    try {
      const created = await governanceApi.skills.create({
        name: newName.trim(),
        description: newDesc.trim(),
        version: newVer.trim() || "1.0.0",
        body: newBody,
      });
      setCreateOpen(false);
      setNewName("");
      setNewDesc("");
      setNewVer("1.0.0");
      setNewBody("");
      setQuery("");
      await loadPackages(false);
      setSelectedId(created.package_id);
      await loadPackageDetail(created.package_id, created.id);
      setNotice(
        `Created ${created.name} ${created.version} — scanner result: ${reviewStateLabel(created.review_state)} (${created.findings.length} finding(s)).`,
      );
    } catch (err) {
      setCreateError(errorMessage(err, "Could not create skill package."));
    } finally {
      setBusy(null);
    }
  };

  const submitNewVersion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    setAddError(null);
    setBusy("new-version");
    try {
      const created = await governanceApi.skills.createVersion(detail.id, {
        version: addVer.trim(),
        body: addBody,
      });
      setVersionOpen(false);
      setAddVer("");
      setAddBody("");
      await refreshCurrent(created.id);
      setSelectedVersionId(created.id);
      setVersionDetail(created);
      setNotice(`Added version ${created.version} — review state: ${reviewStateLabel(created.review_state)}.`);
    } catch (err) {
      setAddError(errorMessage(err, "Could not add version."));
    } finally {
      setBusy(null);
    }
  };

  const handleAssign = async () => {
    if (busy || !versionDetail || !assignAgentId || versionDetail.id !== selectedVersionId) return;
    setBusy("assign");
    setActionError(null);
    try {
      await governanceApi.skills.assign(versionDetail.id, assignAgentId);
      setNotice("Skill version assigned.");
      await loadPackageDetail(detail!.id, versionDetail.id);
    } catch (err) {
      setActionError(errorMessage(err, "Could not assign skill."));
    } finally {
      setBusy(null);
    }
  };

  const handleUnassign = async (agentId: string) => {
    if (!versionDetail) return;
    setBusy(`unassign-${agentId}`);
    setActionError(null);
    try {
      await governanceApi.skills.unassign(versionDetail.id, agentId);
      await loadPackageDetail(detail!.id, versionDetail.id);
    } catch (err) {
      setActionError(errorMessage(err, "Could not unassign skill."));
    } finally {
      setBusy(null);
    }
  };

  const agentName = useMemo(() => {
    const map = new Map(agents.map((a) => [a.id, a.name]));
    return (id: string) => map.get(id) || `Agent ${shortId(id, 8)}`;
  }, [agents]);

  const versionAssignments = useMemo(
    () => (detail?.assignments ?? []).filter((a) => !versionDetail || a.version_id === versionDetail.id),
    [detail, versionDetail],
  );

  const gateHint = shippingGateHint(versionDetail);
  const isUnreviewed = versionDetail?.review_state === "unreviewed";

  return (
    <div data-testid="skills-page">
      <PageHeader
        eyebrow="Governance"
        title="Skills"
        description="Governed capability packages. Rejected content cannot ship; warned content needs an explicit privileged decision."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void loadPackages(true)}
              disabled={loading}
              aria-label="Refresh skills"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden />
              Refresh
            </Button>
            {isAdmin && (
              <Button onClick={() => { setCreateError(null); setCreateOpen(true); }} data-testid="new-skill-button">
                <Plus className="h-4 w-4" aria-hidden />
                New skill package
              </Button>
            )}
          </>
        }
      />

      {!isAdmin && (
        <Alert tone="info" className="mb-4">
          Read-only view — only admins can review, approve, publish or assign skill versions.
        </Alert>
      )}
      {notice && (
        <Alert tone="success" className="mb-4" data-testid="skills-notice">
          {notice}
        </Alert>
      )}
      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={() => void loadPackages(false)} />
        </div>
      )}

      {loading && packages.length === 0 ? (
        <LoadingState label="Loading skills registry" />
      ) : packages.length === 0 && !query.trim() ? (
        <EmptyState
          icon={<Package className="h-5 w-5" aria-hidden />}
          title="No skill packages yet"
          description={
            isAdmin
              ? "Create a governed skill package with SKILL.md instructions. Every version is scanned before it can ship."
              : "Governed skill packages created by an admin will appear here."
          }
          action={
            isAdmin ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden />
                New skill package
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <Card className="lg:col-span-4">
            <CardHeader
              title="Packages"
              action={<span className="font-mono text-xs text-muted">{totalPackages}</span>}
            />
            <CardBody className="p-2">
              <div className="mb-2 px-1">
                <Input
                  aria-label="Filter skills by name"
                  placeholder="Search name or description…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              {packages.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted">No packages match this search.</p>
              ) : (
                <ul className="space-y-1" data-testid="skill-package-list">
                  {packages.map((pkg) => {
                    const active = pkg.id === selectedId;
                    const badgeState = pkg.latest_version?.review_state ?? "unreviewed";
                    return (
                      <li key={pkg.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(pkg.id)}
                          className={cx(
                            "w-full rounded-lg border px-3 py-3 text-left transition-colors",
                            active
                              ? "border-accent/35 bg-accent/10"
                              : "border-transparent hover:border-line/20 hover:bg-raised/60",
                          )}
                          data-testid={`skill-package-${pkg.name}`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="break-all font-mono text-sm font-medium text-ink">{pkg.name}</span>
                            <Badge tone={reviewStateTone(badgeState)}>{reviewStateLabel(badgeState)}</Badge>
                          </div>
                          {pkg.description && (
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{pkg.description}</p>
                          )}
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-faint">
                            <span>{pkg.version_count} version(s)</span>
                            {pkg.published_version ? (
                              <Badge tone="accent">Published {pkg.published_version.version}</Badge>
                            ) : (
                              <span>Unpublished</span>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardBody>
          </Card>

          <div className="space-y-5 lg:col-span-8">
            {detailLoading && !detail ? (
              <Card><LoadingState label="Loading package" /></Card>
            ) : !detail ? (
              <Card><CardBody><p className="text-sm text-muted">Select a package on the left to inspect versions and review evidence.</p></CardBody></Card>
            ) : (
              <>
                <Card>
                  <CardHeader
                    title={<span className="break-all font-mono text-base">{detail.name}</span>}
                    description={detail.description || undefined}
                    action={
                      isAdmin ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setAddError(null);
                            setAddVer("1.0.1");
                            setAddBody("");
                            setVersionOpen(true);
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden />
                          New version
                        </Button>
                      ) : undefined
                    }
                  />
                  <CardBody className="space-y-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <label htmlFor={`${prefix}-version`} className="text-xs font-medium text-muted">
                        Version
                      </label>
                      <Select
                        id={`${prefix}-version`}
                        wrapperClassName="w-auto min-w-[240px]"
                        value={selectedVersionId ?? ""}
                        onChange={(e) => void onSelectVersion(e.target.value)}
                      >
                        {detail.versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.version} — {reviewStateLabel(v.review_state)}{v.published ? " (published)" : ""}
                          </option>
                        ))}
                      </Select>
                    </div>
                    {actionError && (
                      <Alert tone="error" data-testid="skill-action-error">{actionError}</Alert>
                    )}
                    {versionDetail ? (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={reviewStateTone(versionDetail.review_state)} dot>
                            {reviewStateLabel(versionDetail.review_state)}
                          </Badge>
                          {versionDetail.published && <Badge tone="accent">Published</Badge>}
                          {versionDetail.privileged_override && <Badge tone="violet">Privileged override</Badge>}
                        </div>

                        {versionDetail.review_summary && (
                          <p className="rounded-lg border border-line/15 bg-bg/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
                            {versionDetail.review_summary}
                          </p>
                        )}
                        {versionDetail.privileged_override && versionDetail.override_note && (
                          <p className="text-xs text-amber-200">Override note: {versionDetail.override_note}</p>
                        )}

                        {gateHint && (
                          <Alert tone={versionDetail.review_state === "reject" ? "error" : "warning"} data-testid="shipping-gate-reason">
                            {gateHint}
                          </Alert>
                        )}

                        {isAdmin ? (
                          <div className="flex flex-wrap items-center gap-2 border-t border-line/10 pt-4">
                            <Button variant="secondary" size="sm" loading={busy === "review"} onClick={() => void runReview()}>
                              <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                              Run review
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={isUnreviewed}
                              title={isUnreviewed ? "Run review first" : undefined}
                              onClick={() => { setDecisionNote(""); setDecisionModal("approve"); }}
                            >
                              Approve
                            </Button>
                            <Button
                              variant="primary"
                              size="sm"
                              loading={busy === "publish"}
                              disabled={versionDetail.published}
                              onClick={() => void runDecision("publish")}
                              data-testid="skill-publish-button"
                            >
                              Publish
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => { setDecisionNote(""); setDecisionModal("reject"); }}
                            >
                              Reject
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!versionDetail.published}
                              onClick={() => setConfirmUnpublish(true)}
                            >
                              Unpublish
                            </Button>
                          </div>
                        ) : (
                          <p className="border-t border-line/10 pt-3 text-xs text-faint">
                            Review and shipping decisions require an admin.
                          </p>
                        )}

                        {versionDetail.body !== null ? (
                          <div>
                            <p className="mc-label mb-2">SKILL.md content (immutable once versioned)</p>
                            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line/15 bg-bg/60 p-3.5 font-mono text-xs leading-relaxed text-ink">
                              {versionDetail.body}
                            </pre>
                          </div>
                        ) : (
                          <p className="text-xs text-muted">Body is hidden for your principal.</p>
                        )}

                        {isAdmin && (
                          <div className="rounded-xl border border-line/15 bg-bg/30 p-4">
                            <p className="text-sm font-medium text-ink">Assign to agent</p>
                            <div className="mt-3 flex flex-wrap items-end gap-2">
                              <Select
                                aria-label="Select agent to assign"
                                wrapperClassName="min-w-[200px] flex-1"
                                value={assignAgentId}
                                onChange={(e) => setAssignAgentId(e.target.value)}
                              >
                                {agents.length === 0 && <option value="">No agents available</option>}
                                {agents.map((a) => (
                                  <option key={a.id} value={a.id}>{a.name}</option>
                                ))}
                              </Select>
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={!versionDetail.published || !assignAgentId}
                                loading={busy === "assign"}
                                onClick={() => void handleAssign()}
                              >
                                Assign
                              </Button>
                            </div>
                            {!versionDetail.published && (
                              <p className="mt-2 text-xs text-amber-200">Publish first to assign</p>
                            )}
                            {versionAssignments.length > 0 ? (
                              <ul className="mt-3 divide-y divide-line/10">
                                {versionAssignments.map((a) => (
                                  <li key={a.assignment_id} className="flex items-center justify-between gap-3 py-2 text-sm">
                                    <span className="text-ink">
                                      {a.agent_name || agentName(a.agent_id)}
                                      <span className="ml-2 font-mono text-xs text-faint">{shortId(a.agent_id, 8)}</span>
                                    </span>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      loading={busy === `unassign-${a.agent_id}`}
                                      onClick={() => void handleUnassign(a.agent_id)}
                                    >
                                      Unassign
                                    </Button>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="mt-3 text-xs text-muted">No agents assigned to this version.</p>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-muted">This package has no versions.</p>
                    )}
                  </CardBody>
                </Card>

                {versionDetail && (
                  <Card data-testid="findings-panel">
                    <CardHeader
                      title={`Review evidence (${versionDetail.findings.length})`}
                      description="Findings are deterministic heuristic review evidence, not a safety guarantee."
                    />
                    <CardBody>
                      {versionDetail.findings.length === 0 ? (
                        <p className="text-sm text-muted">No findings — scanner returned clean.</p>
                      ) : (
                        <ul className="space-y-2.5">
                          {versionDetail.findings.map((f) => (
                            <li key={f.id} className="rounded-lg border border-line/15 bg-bg/40 p-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge tone={severityTone(f.severity)}>{f.severity}</Badge>
                                <code className="font-mono text-xs text-ink">{f.rule_id}</code>
                                {f.line !== null && <span className="font-mono text-xs text-faint">line {f.line}</span>}
                              </div>
                              <div className="mt-2">
                                <code className="break-all font-mono text-xs text-muted">{f.snippet}</code>
                              </div>
                              <p className="mt-1 text-xs text-muted">{f.explanation}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardBody>
                  </Card>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* New skill package modal */}
      <Modal
        open={createOpen}
        onClose={() => busy !== "create" && setCreateOpen(false)}
        title="New skill package"
        description="Every version is scanned on creation. Rejected content can never ship."
        size="lg"
        busy={busy === "create"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={busy === "create"}>Cancel</Button>
            <Button type="submit" form={`${prefix}-create-form`} loading={busy === "create"}>Create package</Button>
          </>
        }
      >
        <form id={`${prefix}-create-form`} onSubmit={submitCreate} className="space-y-4">
          {createError && <Alert tone="error">{createError}</Alert>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Package name" htmlFor={`${prefix}-name`} required hint="Kebab-case: lowercase letters, digits and hyphens (2–64 chars), e.g. deploy-check.">
              <Input
                id={`${prefix}-name`}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="deploy-check"
                maxLength={64}
              />
            </Field>
            <Field label="Initial version" htmlFor={`${prefix}-ver`} required hint="Semantic version like 1.0.0">
              <Input
                id={`${prefix}-ver`}
                value={newVer}
                onChange={(e) => setNewVer(e.target.value)}
                maxLength={40}
              />
            </Field>
          </div>
          <Field label="Description" htmlFor={`${prefix}-desc`} optional>
            <Input
              id={`${prefix}-desc`}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              maxLength={500}
            />
          </Field>
          <Field label="SKILL.md content" htmlFor={`${prefix}-body`} required hint="Markdown instructions scanned by the deterministic heuristic rules.">
            <Textarea
              id={`${prefix}-body`}
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              maxLength={50000}
              className="min-h-[180px] font-mono text-xs"
              placeholder="# Skill instructions"
            />
          </Field>
        </form>
      </Modal>

      {/* New version modal */}
      <Modal
        open={versionOpen}
        onClose={() => busy !== "new-version" && setVersionOpen(false)}
        title={`Add version to ${detail?.name ?? "package"}`}
        description="New versions start unpublished with a fresh scan. Published version bodies never change."
        size="lg"
        busy={busy === "new-version"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setVersionOpen(false)} disabled={busy === "new-version"}>Cancel</Button>
            <Button type="submit" form={`${prefix}-addver-form`} loading={busy === "new-version"}>Create version</Button>
          </>
        }
      >
        <form id={`${prefix}-addver-form`} onSubmit={submitNewVersion} className="space-y-4">
          {addError && <Alert tone="error">{addError}</Alert>}
          <Field label="Version" htmlFor={`${prefix}-addver`} required hint="Semantic version e.g. 1.1.0">
            <Input id={`${prefix}-addver`} value={addVer} onChange={(e) => setAddVer(e.target.value)} maxLength={40} />
          </Field>
          <Field label="SKILL.md content" htmlFor={`${prefix}-addbody`} required>
            <Textarea
              id={`${prefix}-addbody`}
              value={addBody}
              onChange={(e) => setAddBody(e.target.value)}
              maxLength={50000}
              className="min-h-[180px] font-mono text-xs"
            />
          </Field>
        </form>
      </Modal>

      {/* Approve / Reject modal */}
      <Modal
        open={decisionModal !== null}
        onClose={() => setDecisionModal(null)}
        title={
          decisionModal === "reject"
            ? "Reject skill version"
            : versionDetail?.review_state === "warn"
              ? "Approve warned content with privileged override?"
              : "Approve skill version"
        }
        description={
          decisionModal === "reject"
            ? "Administrative rejection blocks shipping. Content can only ship again as a new reviewed version."
            : versionDetail?.review_state === "warn"
              ? "This version triggered warn-level findings. Approving grants an explicit privileged override that permits publishing."
              : "Record your review approval note (optional)."
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDecisionModal(null)}>Cancel</Button>
            <Button
              variant={decisionModal === "reject" ? "danger" : "primary"}
              loading={busy === "approve" || busy === "reject"}
              onClick={() => {
                const kind = decisionModal;
                if (!kind) return;
                setDecisionModal(null);
                void runDecision(kind, decisionNote);
              }}
            >
              {decisionModal === "reject" ? "Reject version" : versionDetail?.review_state === "warn" ? "Approve with override" : "Approve"}
            </Button>
          </>
        }
      >
        {decisionModal === "approve" && versionDetail?.review_state === "warn" && (
          <Alert tone="warning" className="mb-3">
            Explicit privileged decision required: warnings will remain visible and shipping requires a separate Publish step.
          </Alert>
        )}
        <Field
          label={decisionModal === "reject" ? "Rejection reason" : "Decision note"}
          htmlFor={`${prefix}-decision-note`}
          optional={decisionModal !== "reject"}
        >
          <Textarea
            id={`${prefix}-decision-note`}
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
            maxLength={1000}
            className="min-h-[100px]"
            placeholder={versionDetail?.review_state === "warn" ? "Why the warn findings are acceptable here…" : "Notes for the audit trail…"}
          />
        </Field>
      </Modal>

      <ConfirmDialog
        open={confirmUnpublish}
        title="Unpublish this version?"
        description="Agents will stop receiving this skill version until it is published again."
        confirmLabel="Unpublish"
        tone="primary"
        onConfirm={() => { setConfirmUnpublish(false); void runDecision("unpublish"); }}
        onClose={() => setConfirmUnpublish(false)}
      />
    </div>
  );
}
