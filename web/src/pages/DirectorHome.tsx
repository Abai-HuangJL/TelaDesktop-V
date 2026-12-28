import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, Trash2 } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { directorHash } from "../lib/router";
import type { DirectorProjectSummary } from "../lib/types";
import { Badge, Button, Card, CardBody, EmptyState, Field, Input, Select, Spinner, usePageMeta } from "../components/ui";
import { toast } from "../stores/toasts";

const ASPECTS = ["9:16", "16:9"];
const TIERS = [4, 5, 8, 12, 15];
const STYLES = [
  { value: "BASE_LIVE", label: "写实" },
  { value: "BASE_ANIME", label: "动画" },
  { value: "BASE_2D", label: "2D" },
  { value: "BASE_INK", label: "水墨" },
];

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.detail ? `${error.message}（${error.detail}）` : error.message;
  return error instanceof Error ? error.message : "操作失败";
}

export function DirectorHome({ onNavigate }: { onNavigate: (hash: string) => void }) {
  usePageMeta("导演台", "一句话创意或已有剧本 → 资产 → 分镜 → H3 提示词 → 逐镜成片");
  const [entry, setEntry] = useState<"idea" | "script">("idea");
  const [title, setTitle] = useState("");
  const [idea, setIdea] = useState("");
  const [script, setScript] = useState("");
  const [aspect, setAspect] = useState("9:16");
  const [durationTier, setDurationTier] = useState(8);
  const [styleBase, setStyleBase] = useState("BASE_LIVE");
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
        g0: { aspect, durationTier, styleBase },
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
      toast.success("已删除导演项目");
    },
    onError: (error) => toast.error("删除失败", errorText(error)),
  });
  const items: DirectorProjectSummary[] = projects.data?.projects ?? [];
  const canCreate = entry === "idea" ? Boolean(idea.trim()) : Boolean(script.trim());

  return (
    <div className="page">
      <header className="director-head">
        <div className="row gap-2">
          <Clapperboard size={18} />
          <h1>导演台</h1>
        </div>
        <p className="muted">
          两条链共用同一条流水线：锁卡 → 大纲 → 剧本 → 资产 → 分镜 → 提示词 → 渲染 → 投喂包。
        </p>
      </header>

      <Card>
        <CardBody>
          <div className="row gap-2">
            <Button variant={entry === "idea" ? "primary" : "secondary"} size="sm" onClick={() => setEntry("idea")}>
              一句话创意
            </Button>
            <Button variant={entry === "script" ? "primary" : "secondary"} size="sm" onClick={() => setEntry("script")}>
              已有剧本
            </Button>
          </div>
          <Field label="项目名">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：凶宅" />
          </Field>
          {entry === "idea" ? (
            <Field label="一句话创意" hint="链 1 会先出大纲，再出剧本。">
              <Input value={idea} onChange={(event) => setIdea(event.target.value)} />
            </Field>
          ) : (
            <Field label="剧本" hint="链 2 默认先做剧本体检，可跳过并留痕。">
              <textarea
                className="input textarea"
                rows={10}
                value={script}
                onChange={(event) => setScript(event.target.value)}
              />
            </Field>
          )}
          <div className="row gap-2">
            <Field label="画幅">
              <Select value={aspect} onChange={(event) => setAspect(event.target.value)}>
                {ASPECTS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="时长档（秒）">
              <Select value={durationTier} onChange={(event) => setDurationTier(Number(event.target.value))}>
                {TIERS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="画风基底">
              <Select value={styleBase} onChange={(event) => setStyleBase(event.target.value)}>
                {STYLES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Button
            variant="primary"
            loading={create.isPending}
            disabled={!canCreate}
            onClick={() => create.mutate()}
          >
            创建并进入工作台
          </Button>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <h2>最近项目</h2>
          {projects.isLoading ? (
            <Spinner />
          ) : items.length === 0 ? (
            <EmptyState title="还没有导演项目" description="用上面的表单创建第一个。" />
          ) : (
            <ul className="director-list">
              {items.map((item) => (
                <li key={item.id} className="row gap-2">
                  <Button variant="ghost" onClick={() => onNavigate(directorHash(item.id))}>
                    {item.title}
                  </Button>
                  <Badge>{item.entry === "idea" ? "链 1" : "链 2"}</Badge>
                  <span className="muted small">
                    {item.assetCount} 资产 · {item.shotCount} 段 · {item.updatedAt}
                  </span>
                  <span className="spacer" />
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<Trash2 size={14} />}
                    loading={remove.isPending && remove.variables === item.id}
                    onClick={() => remove.mutate(item.id)}
                  >
                    删除
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
