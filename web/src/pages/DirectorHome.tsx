import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, Clapperboard, Lightbulb, ScrollText, Trash2 } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { directorHash } from "../lib/router";
import type { DirectorProjectSummary } from "../lib/types";
import { Badge, Button, ConfirmDialog, EmptyState, Field, InlineAlert, Input, Spinner, usePageMeta } from "../components/ui";
import { toast } from "../stores/toasts";

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.detail ? `${error.message}（${error.detail}）` : error.message;
  return error instanceof Error ? error.message : "操作失败";
}

function updatedLabel(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function DirectorHome({ onNavigate }: { onNavigate: (hash: string) => void }) {
  usePageMeta("导演台", "一句话创意或已有剧本 → 资产 → 分镜 → H3 提示词 → 逐镜成片");
  const [entry, setEntry] = useState<"idea" | "script">("idea");
  const [title, setTitle] = useState("");
  const [idea, setIdea] = useState("");
  const [script, setScript] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DirectorProjectSummary | null>(null);
  const queryClient = useQueryClient();
  const projects = useQuery({
    queryKey: ["director-projects"],
    queryFn: () => api.directorProjects(),
  });
  const create = useMutation({
    mutationFn: () =>
      api.directorCreate({
        entry,
        title: title || "未命名导演项目",
        idea,
        script,
      }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ["director-projects"] });
      onNavigate(directorHash(data.project.id));
    },
    onError: (error) => toast.error("创建失败", errorText(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.directorDelete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["director-projects"] });
      setDeleteTarget(null);
      toast.success("已删除导演项目");
    },
    onError: (error) => toast.error("删除失败", errorText(error)),
  });
  const items: DirectorProjectSummary[] = projects.data?.projects ?? [];
  const canCreate = entry === "idea" ? Boolean(idea.trim()) : Boolean(script.trim());

  return (
    <div className="page director-page director-home">
      <header className="director-head">
        <div className="director-head-main">
          <h2>导演台</h2>
          <p className="muted small">
            两条链共用同一条流水线：锁卡 → 大纲 → 剧本 → 资产 → 分镜 → 提示词 → 渲染 → 投喂包。
          </p>
        </div>
        <div className="row gap-2 wrap">
          <Badge tone="neutral">7 步流水线</Badge>
          <Badge tone="neutral">一句话创意 / 已有剧本</Badge>
        </div>
      </header>

      <section className="wb-card" aria-label="新建导演项目">
        <header className="wb-card-head">
          <Clapperboard size={15} />
          <h3>新建项目</h3>
          <span className="muted small">先选入口，再写下创意或粘贴剧本</span>
        </header>
        <div className="wb-card-body">
          <div className="director-entry-grid" role="tablist" aria-label="创作入口">
            <button
              type="button"
              role="tab"
              id="director-tab-idea"
              aria-selected={entry === "idea"}
              aria-controls="director-create-panel"
              className={`mode-card director-entry-card ${entry === "idea" ? "is-active" : ""}`}
              onClick={() => setEntry("idea")}
            >
              <span className="mode-card-top">
                <Lightbulb size={14} aria-hidden />
                <span className="mode-card-label">一句话创意</span>
                {entry === "idea" && <Check size={14} className="mode-card-check" aria-hidden />}
              </span>
              <span className="mode-card-desc">链 1 · 先根据创意生成大纲，再生成剧本。</span>
            </button>
            <button
              type="button"
              role="tab"
              id="director-tab-script"
              aria-selected={entry === "script"}
              aria-controls="director-create-panel"
              className={`mode-card director-entry-card ${entry === "script" ? "is-active" : ""}`}
              onClick={() => setEntry("script")}
            >
              <span className="mode-card-top">
                <ScrollText size={14} aria-hidden />
                <span className="mode-card-label">已有剧本</span>
                {entry === "script" && <Check size={14} className="mode-card-check" aria-hidden />}
              </span>
              <span className="mode-card-desc">链 2 · 默认先做剧本体检（可跳过并留痕），再抽取资产与切分镜。</span>
            </button>
          </div>

          <div
            id="director-create-panel"
            role="tabpanel"
            aria-labelledby={entry === "idea" ? "director-tab-idea" : "director-tab-script"}
            className="director-create-form"
          >
            <Field label="项目名" hint="可稍后修改；留空则使用「未命名导演项目」。">
              <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：凶宅" />
            </Field>
            {entry === "idea" ? (
              <Field
                label="一句话创意"
                hint="可以多写几句：主角、处境、冲突、反转或想要的钩子。链 1 会先根据它生成大纲，再生成剧本。"
              >
                <textarea
                  className="input textarea"
                  rows={5}
                  value={idea}
                  onChange={(event) => setIdea(event.target.value)}
                  placeholder="例如：被前男友抛弃的入殓师，发现他新女友的遗体上有自己的指纹。"
                />
              </Field>
            ) : (
              <Field label="剧本" hint="链 2 默认先做剧本体检（可跳过并留痕），再抽取资产与切分镜。">
                <textarea
                  className="input textarea"
                  rows={10}
                  value={script}
                  onChange={(event) => setScript(event.target.value)}
                  placeholder="粘贴场次、动作、人物台词；支持单场或整集。"
                />
              </Field>
            )}
            <InlineAlert tone="info" title="画幅 / 时长档 / 画风在哪里设置？">
              创建后进入「锁卡」阶段统一设置；后续资产、分镜与提示词都跟随锁卡。创建表单不再重复填写，避免后续改卡。
            </InlineAlert>
          </div>
        </div>
      </section>

      <div className="workbench-footer director-footer">
        <span className="muted small">
          {canCreate ? "创建后进入锁卡阶段，画幅 / 时长档 / 画风在那里统一设置。" : "先填写创意或剧本才能创建项目。"}
        </span>
        <span className="spacer" />
        <Button
          variant="primary"
          className="director-create-submit"
          loading={create.isPending}
          disabled={!canCreate}
          trailing={<ChevronRight size={16} aria-hidden />}
          onClick={() => create.mutate()}
        >
          创建并进入工作台
        </Button>
      </div>

      <section className="wb-card" aria-label="最近项目">
        <header className="wb-card-head">
          <Clapperboard size={15} />
          <h3>最近项目</h3>
          {items.length > 0 && <span className="muted small">共 {items.length} 个</span>}
        </header>
        <div className="wb-card-body">
          {projects.isLoading ? (
            <Spinner />
          ) : items.length === 0 ? (
            <EmptyState title="还没有导演项目" description="用上面的表单创建第一个。" />
          ) : (
            <ul className="director-projects">
              {items.map((item) => (
                <li key={item.id} className="director-project-row">
                  <button
                    type="button"
                    className="director-project-main"
                    onClick={() => onNavigate(directorHash(item.id))}
                    aria-label={`打开导演项目：${item.title}`}
                  >
                    <span className="director-project-icon" aria-hidden>
                      <Clapperboard size={16} />
                    </span>
                    <span className="director-project-text">
                      <span className="director-project-title">{item.title}</span>
                      <span className="director-project-meta">
                        <Badge tone="neutral">{item.entry === "idea" ? "链 1 · 一句话创意" : "链 2 · 已有剧本"}</Badge>
                        <span>{item.assetCount} 个资产</span>
                        <span aria-hidden>·</span>
                        <span>{item.shotCount} 个分镜段</span>
                        <span aria-hidden>·</span>
                        <span>更新于 {updatedLabel(item.updatedAt)}</span>
                      </span>
                    </span>
                    <ChevronRight size={16} className="director-project-chevron" aria-hidden />
                  </button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="director-project-delete"
                    icon={<Trash2 size={14} />}
                    loading={remove.isPending && remove.variables === item.id}
                    aria-label={`删除 ${item.title}`}
                    onClick={() => setDeleteTarget(item)}
                  >
                    删除
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setDeleteTarget(null);
        }}
        title={`删除导演项目「${deleteTarget?.title || ""}」？`}
        description="项目数据与输出目录（资产图、分镜成片、成片与投喂包等）会一并删除，无法恢复。"
        confirmLabel="删除项目"
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget.id);
        }}
      />
    </div>
  );
}
