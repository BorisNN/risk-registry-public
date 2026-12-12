// @ts-nocheck
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getCatalogs, getDraft, getProcess, linkAsset, linkControlToRisk, linkKriToRisk, linkRiskProcess, saveAi, saveAsset, saveControl, saveDraft, saveKri, saveRisk, submitAssessment } from "@/lib/registry/api";
import { blankAnchor, blankAsset, blankControl, blankKri, blankRisk, blankSubprocess, normalizeDraft } from "@/lib/registry/draft";
import { dictChoices, dictValues, formatWhen, messageOf } from "@/lib/registry/format";
import { STATUSES } from "@/lib/registry/types";
import { treatmentTitle } from "@/lib/registry/treatment";
import { TreatmentChoice } from "@/components/treatment-panels";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";
import { Button, DictInput, Field, Modal, PageHeader, Panel, SelectInput, TextArea, TextInput } from "@/components/ui";
import { ProcessEditor } from "@/components/process-editor";
import { RiskEditor } from "@/components/risk-editor";

function withCurrent(options, current) {
	if (current && !options.includes(current)) return [current, ...options];
	return options;
}
function fold(value) {
	return value.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");
}
function closeWord(left, right) {
	if (left === right) return true;
	const size = Math.min(left.length, right.length, 5);
	return size >= 4 && left.slice(0, size) === right.slice(0, size);
}
function similarNames(query, names) {
	const q = fold(query);
	if (q.length < 3) return [];
	const words = q.split(" ").filter((word) => word.length >= 3);
	const hits = [];
	const seen = /* @__PURE__ */ new Set();
	for (const name of names) {
		const n = fold(name);
		if (!n || seen.has(n)) continue;
		const nameWords = n.split(" ").filter((word) => word.length >= 3);
		if (!(n === q || n.includes(q) || q.includes(n) || words.length > 0 && words.every((word) => n.includes(word) || nameWords.some((other) => closeWord(word, other))))) continue;
		seen.add(n);
		hits.push(name);
		if (hits.length >= 4) break;
	}
	return hits.sort((a, b) => Number(fold(b) === q) - Number(fold(a) === q));
}
function assetFrom(item) {
	return {
		id: item.id,
		name: item.name,
		description: item.description || "",
		owner: item.owner || "",
		isPd: item.isPd || "Нет",
		isTp: item.isTp || "Не связан",
		comment: item.comment || "",
		locked: true
	};
}
function riskLink(item) {
	return {
		...blankRisk(),
		id: item.id,
		name: item.name,
		description: item.description || "",
		owner: item.owner || "",
		levelBefore: item.levelBefore || "Не оценено",
		levelAfter: item.levelAfter || "Не оценено",
		status: item.status || "Черновик",
		riskType: item.riskType || "",
		causes: item.causes || "",
		consequences: item.consequences || "",
		comment: item.comment || "",
		treatment: item.treatment || "",
		locked: true
	};
}
function buildTree(data, parentSubId, seen = /* @__PURE__ */ new Set()) {
	if (parentSubId && seen.has(parentSubId)) return [];
	const nextSeen = new Set(seen);
	if (parentSubId) nextSeen.add(parentSubId);
	return data.subprocesses.filter((item) => (item.parentSubId || "") === parentSubId && !nextSeen.has(item.id)).map((item) => ({
		...blankSubprocess(),
		id: item.id,
		name: item.name,
		description: item.description,
		owner: item.owner,
		isPd: item.isPd || "Нет",
		isTp: item.isTp || "Не связан",
		comment: item.comment,
		assetsIt: data.it.filter((asset) => asset.subprocessId === item.id).map(assetFrom),
		assetsOs: data.os.filter((asset) => asset.subprocessId === item.id).map(assetFrom),
		risks: data.risks.filter((risk) => risk.subprocessId === item.id).map(riskLink),
		subprocesses: buildTree(data, item.id, nextSeen)
	}));
}
function subtreeHasBody(sub) {
	return sub.assetsIt.some((item) => item.name.trim()) || sub.assetsOs.some((item) => item.name.trim()) || sub.risks.some((item) => item.name.trim()) || sub.controls.some((item) => item.name.trim()) || sub.kris.some((item) => item.name.trim()) || sub.subprocesses.some((child) => child.name.trim() || subtreeHasBody(child));
}
function unnamedLinked(nodes) {
	return nodes.some((sub) => !sub.name.trim() && subtreeHasBody(sub) || unnamedLinked(sub.subprocesses));
}
const SESSION_KEY = "kontur-assessment-session";
function readSession() {
	try {
		const raw = localStorage.getItem(SESSION_KEY);
		if (raw) {
			const parsed = JSON.parse(raw);
			return {
				finished: Array.isArray(parsed.finished) ? parsed.finished.filter((item) => item && typeof item.processId === "string" && item.processId && typeof item.title === "string") : [],
				editorOpen: parsed.editorOpen !== false,
				draft: normalizeDraft(parsed.draft)
			};
		}
		const legacy = localStorage.getItem("kontur-assessment-draft");
		if (!legacy) return null;
		return {
			finished: [],
			editorOpen: true,
			draft: normalizeDraft(JSON.parse(legacy))
		};
	} catch {
		return null;
	}
}
function writeSession(session) {
	localStorage.setItem(SESSION_KEY, JSON.stringify(session));
	localStorage.removeItem("kontur-assessment-draft");
}
function namedRows(items) {
	return items.some((item) => item.name.trim());
}
function draftHasWork(draft) {
	if (draft.process.name.trim() || draft.processId || draft.anchor.name.trim() || draft.anchorSubId) return true;
	if (namedRows(draft.assetsIt) || namedRows(draft.assetsOs) || namedRows(draft.ai) || namedRows(draft.risks) || namedRows(draft.controls) || namedRows(draft.kris)) return true;
	const walk = (nodes) => nodes.some((node) => node.name.trim() || namedRows(node.assetsIt) || namedRows(node.assetsOs) || namedRows(node.risks) || namedRows(node.controls) || namedRows(node.kris) || walk(node.subprocesses));
	return walk(draft.subprocesses);
}
function nextDraft(current, initiator) {
	return {
		...normalizeDraft(null),
		initiator,
		unit: current.unit,
		direction: current.direction
	};
}
function riskIdsIn(draft) {
	const ids = [];
	const take = (risks) => {
		for (const risk of risks) if (risk.id) ids.push(risk.id);
	};
	const walk = (nodes) => {
		for (const node of nodes) {
			take(node.risks);
			walk(node.subprocesses);
		}
	};
	take(draft.risks);
	walk(draft.subprocesses);
	return ids;
}
function peekAssessmentDraft() {
	const session = readSession();
	if (!session || !draftHasWork(session.draft)) return null;
	const title = (session.draft.anchorSubId ? session.draft.anchor.name : session.draft.process.name).trim();
	return { title };
}
function AssessWizard({ fresh = false }) {
	const catalogs = useAuthedQuery(["catalogs"], () => getCatalogs());
	const refresh = useRefresh();
	const { user } = useCurrentUserState();
	const profileName = (user?.displayName || user?.primaryEmail || "").trim();
	const [draft, setDraft] = useState(() => normalizeDraft(null));
	const [ready, setReady] = useState(false);
	const [savedAt, setSavedAt] = useState("");
	const [saving, setSaving] = useState(false);
	const [finished, setFinished] = useState([]);
	const [editorOpen, setEditorOpen] = useState(true);
	const [expanded, setExpanded] = useState({});
	const [query, setQuery] = useState("");
	const [queryDirty, setQueryDirty] = useState(false);
	const [processReadyId, setProcessReadyId] = useState("");
	const [unitDraft, setUnitDraft] = useState("");
	const [processFill, setProcessFill] = useState(false);
	const draftRef = useRef(draft);
	const finishedRef = useRef(finished);
	const saveTimer = useRef(null);
	const holdSave = useRef(false);
	const inflight = useRef(Promise.resolve());
	const draftSeq = useRef(0);
	draftRef.current = draft;
	finishedRef.current = finished;
	const dict = catalogs.data?.dictionaries;
	const processes = catalogs.data?.processes ?? [];
	const subprocesses = catalogs.data?.subprocesses ?? [];
	const employees = useMemo(() => {
		const names = new Set(dictValues(dict, "employee"));
		for (const row of catalogs.data?.org ?? []) if (row.employee) names.add(row.employee);
		return [...names];
	}, [catalogs.data?.org, dict]);
	const units = useMemo(() => {
		const names = new Set(dictValues(dict, "unit"));
		for (const row of catalogs.data?.org ?? []) if (row.unit) names.add(row.unit);
		return [...names];
	}, [catalogs.data?.org, dict]);
	const directions = dictValues(dict, "direction");
	const detail = useAuthedQuery(["assess-process", draft.processId], () => draft.processId ? getProcess({ data: draft.processId }) : Promise.resolve(null));
	useEffect(() => {
		if (fresh) {
			const blank = normalizeDraft(null);
			setDraft(blank);
			setFinished([]);
			setEditorOpen(true);
			writeSession({ finished: [], editorOpen: true, draft: blank });
			setReady(true);
			return;
		}
		let cancelled = false;
		const local = readSession();
		getDraft().then((envelope) => {
			if (cancelled) return;
			const serverDraft = envelope ? normalizeDraft(envelope.draft) : null;
			const localDraft = local?.draft ?? null;
			let next = normalizeDraft(null);
			if (localDraft && draftHasWork(localDraft)) next = localDraft;
			else if (serverDraft && draftHasWork(serverDraft)) next = serverDraft;
			else if (localDraft) next = localDraft;
			else if (serverDraft) next = serverDraft;
			setDraft(next);
			setFinished(local?.finished ?? []);
			setEditorOpen(local ? local.editorOpen : true);
			if (envelope) setSavedAt(envelope.updatedAt);
		}).catch(() => {
			if (cancelled) return;
			if (local) {
				setDraft(local.draft);
				setFinished(local.finished);
				setEditorOpen(local.editorOpen);
			}
		}).finally(() => {
			if (!cancelled) setReady(true);
		});
		return () => {
			cancelled = true;
		};
	}, [fresh]);
	useEffect(() => {
		if (!ready || holdSave.current) return;
		writeSession({
			finished,
			editorOpen,
			draft
		});
		if (saveTimer.current) clearTimeout(saveTimer.current);
		saveTimer.current = setTimeout(() => {
			if (holdSave.current) return;
			const seq = ++draftSeq.current;
			const job = saveDraft({ data: draftRef.current }).then((saved) => {
				if (seq === draftSeq.current) setSavedAt(saved.updatedAt);
			}).catch(() => void 0);
			inflight.current = job;
		}, 900);
		return () => {
			if (saveTimer.current) clearTimeout(saveTimer.current);
		};
	}, [
		draft,
		ready,
		finished,
		editorOpen
	]);
	useEffect(() => {
		if (!ready || !profileName) return;
		setDraft((current) => {
			const matched = catalogs.data?.org.find((item) => fold(item.employee) === fold(profileName))?.unit ?? "";
			const unit = current.unit || matched;
			if (current.initiator === profileName && current.unit === unit) return current;
			return {
				...current,
				initiator: profileName,
				unit
			};
		});
	}, [
		catalogs.data?.org,
		profileName,
		ready
	]);
	useEffect(() => {
		if (queryDirty) return;
		setQuery(draft.anchorSubId ? draft.anchor.name : draft.process.name);
	}, [
		draft.anchor.name,
		draft.anchorSubId,
		draft.process.name,
		queryDirty
	]);
	useEffect(() => {
		if (draft.processMode !== "existing" || !draft.processId || !detail.data || detail.data.id !== draft.processId) return;
		const anchor = draft.anchorSubId;
		const key = `${draft.processId}|${anchor}`;
		if (processReadyId === key) return;
		const data = detail.data;
		setProcessReadyId(key);
		setDraft((current) => {
			if (current.processId !== data.id || current.anchorSubId !== anchor || current.processMode !== "existing") return current;
			const root = {
				name: data.name,
				description: current.process.description || data.description,
				owner: current.process.owner || data.owner || current.initiator,
				isPd: current.process.isPd && current.process.isPd !== "Нет" ? current.process.isPd : data.isPd || "Нет",
				isTp: current.process.isTp && current.process.isTp !== "Не связан" ? current.process.isTp : data.isTp || "Не связан",
				comment: current.process.comment || data.comment,
				units: current.process.units.length ? current.process.units : data.units
			};
			if (anchor) {
				const node = data.subprocesses.find((item) => item.id === anchor);
				if (!node) return {
					...current,
					process: {
						...root,
						name: data.name
					},
					direction: current.direction || data.direction
				};
				return {
					...current,
					direction: current.direction || data.direction,
					process: {
						...root,
						name: data.name
					},
					anchor: {
						name: current.anchor.name || node.name,
						description: current.anchor.description || node.description,
						owner: current.anchor.owner || node.owner,
						isPd: current.anchor.isPd && current.anchor.isPd !== "Нет" ? current.anchor.isPd : node.isPd || "Нет",
						isTp: current.anchor.isTp && current.anchor.isTp !== "Не связан" ? current.anchor.isTp : node.isTp || "Не связан",
						comment: current.anchor.comment || node.comment
					},
					assetsIt: current.assetsIt.length ? current.assetsIt : data.it.filter((item) => item.subprocessId === node.id).map(assetFrom),
					assetsOs: current.assetsOs.length ? current.assetsOs : data.os.filter((item) => item.subprocessId === node.id).map(assetFrom),
					ai: [],
					risks: current.risks.length ? current.risks : data.risks.filter((item) => item.subprocessId === node.id).map(riskLink),
					subprocesses: current.subprocesses.length ? current.subprocesses : buildTree(data, node.id)
				};
			}
			return {
				...current,
				direction: current.direction || data.direction,
				process: {
					...root,
					name: current.process.name || data.name
				},
				assetsIt: current.assetsIt.length ? current.assetsIt : data.it.filter((item) => !item.subprocessId).map(assetFrom),
				assetsOs: current.assetsOs.length ? current.assetsOs : data.os.filter((item) => !item.subprocessId).map(assetFrom),
				ai: current.ai.length ? current.ai : data.ai.map((item) => ({
					id: item.id,
					name: item.name,
					goal: item.goal
				})),
				risks: current.risks.length ? current.risks : data.risks.filter((item) => !item.subprocessId).map(riskLink),
				subprocesses: current.subprocesses.length ? current.subprocesses : buildTree(data, "")
			};
		});
	}, [
		detail.data,
		draft.anchorSubId,
		draft.processId,
		draft.processMode,
		processReadyId
	]);
	const choices = useMemo(() => {
		const processName = new Map(processes.map((item) => [item.id, item.name]));
		const byId = new Map(subprocesses.map((item) => [item.id, item]));
		function pathOf(id) {
			const names = [];
			const guard = /* @__PURE__ */ new Set();
			let cursor = byId.get(id);
			while (cursor && !guard.has(cursor.id)) {
				guard.add(cursor.id);
				names.push(cursor.name);
				cursor = cursor.parentSubId ? byId.get(cursor.parentSubId) : void 0;
			}
			names.reverse();
			const path = [processName.get(byId.get(id)?.parentId ?? "") ?? "", ...names].filter(Boolean).join(" › ");
			const code = (byId.get(id)?.code || "").trim();
			return code ? `${code} · ${path}` : path;
		}
		const processChoices = processes.map((item) => ({
			id: `p:${item.id}`,
			name: item.name,
			hint: "процесс",
			kind: "process",
			entityId: item.id,
			processId: item.id
		}));
		const subChoices = subprocesses.map((item) => ({
			id: `s:${item.id}`,
			name: item.name,
			hint: `подпроцесс · ${pathOf(item.id)}`,
			kind: "subprocess",
			entityId: item.id,
			processId: item.parentId
		}));
		return [...processChoices, ...subChoices];
	}, [processes, subprocesses]);
	const allNames = useMemo(() => [...processes.map((item) => item.name), ...subprocesses.map((item) => item.name)], [processes, subprocesses]);
	const levels = ["Не оценено", ...(dictValues(dict, "level").length ? dictValues(dict, "level") : [
		"Высокий",
		"Средний",
		"Низкий"
	])].filter((level, index, all) => all.indexOf(level) === index);
	const catalog = {
		it: catalogs.data?.it ?? [],
		os: catalogs.data?.os ?? [],
		controls: catalogs.data?.controls ?? [],
		kris: catalogs.data?.kris ?? [],
		risks: catalogs.data?.risks ?? []
	};
	const editingSub = Boolean(draft.anchorSubId);
	const nodePd = editingSub ? draft.anchor.isPd : draft.process.isPd;
	const nodeTp = editingSub ? draft.anchor.isTp : draft.process.isTp;
	const pdOptions = withCurrent(dictValues(dict, "pd").length ? dictValues(dict, "pd") : ["Нет", "Да"], nodePd);
	const tpOptions = withCurrent(dictValues(dict, "tp").length ? dictValues(dict, "tp") : ["Не связан"], nodeTp);
	const unitFor = catalogs.data?.org.find((item) => fold(item.employee) === fold(profileName || draft.initiator))?.unit ?? "";
	const context = {
		dict,
		aliases: catalogs.data?.aliases ?? [],
		employees,
		levels,
		catalog,
		names: allNames,
		processId: draft.processId,
		subprocessId: draft.anchorSubId || "",
		requireSub: false,
		refresh
	};
	const showWork = Boolean(query.trim() || draft.processId);
	function choose(option) {
		const rootName = option.kind === "process" ? option.name : processes.find((item) => item.id === option.processId)?.name ?? "";
		setQuery(option.name);
		setQueryDirty(false);
		setProcessReadyId("");
		setDraft({
			...draft,
			processMode: "existing",
			processId: option.processId,
			anchorSubId: option.kind === "subprocess" ? option.entityId : "",
			anchor: option.kind === "subprocess" ? {
				...blankAnchor(),
				name: option.name,
				owner: draft.initiator
			} : blankAnchor(),
			process: {
				name: rootName,
				description: "",
				owner: draft.initiator,
				isPd: "Нет",
				isTp: "Не связан",
				comment: "",
				units: draft.unit ? [draft.unit] : []
			},
			subprocesses: [],
			assetsIt: [],
			assetsOs: [],
			ai: [],
			risks: [],
			controls: [],
			kris: []
		});
	}
	function onType(value) {
		setQuery(value);
		setQueryDirty(true);
		const leaving = Boolean(draft.processId || draft.anchorSubId);
		setProcessReadyId("");
		setDraft({
			...draft,
			processMode: "new",
			processId: "",
			anchorSubId: "",
			anchor: blankAnchor(),
			subprocesses: leaving ? [] : draft.subprocesses,
			assetsIt: leaving ? [] : draft.assetsIt,
			assetsOs: leaving ? [] : draft.assetsOs,
			ai: leaving ? [] : draft.ai,
			risks: leaving ? [] : draft.risks,
			controls: leaving ? [] : draft.controls,
			kris: leaving ? [] : draft.kris,
			process: leaving ? {
				name: value,
				description: "",
				owner: draft.initiator,
				isPd: "Нет",
				isTp: "Не связан",
				comment: "",
				units: draft.unit ? [draft.unit] : []
			} : {
				...draft.process,
				name: value
			}
		});
	}
	function patchNode(partial) {
		if (editingSub) setDraft({
			...draft,
			anchor: {
				...draft.anchor,
				...partial
			}
		});
		else setDraft({
			...draft,
			process: {
				...draft.process,
				...partial
			}
		});
	}
	function addAnother() {
		if (draftHasWork(draftRef.current)) {
			setEditorOpen(true);
			return;
		}
		const fresh = nextDraft(draftRef.current, profileName || draftRef.current.initiator);
		setDraft(fresh);
		setQuery("");
		setQueryDirty(false);
		setProcessReadyId("");
		setEditorOpen(true);
	}
	async function commit() {
		const initiator = (profileName || draft.initiator).trim();
		if (!initiator) {
			toast.error("Не удалось определить, кто заполняет. Войдите в систему");
			return;
		}
		const title = (editingSub ? draft.anchor.name : draft.process.name).trim();
		if (!title && !(draft.processMode === "existing" && draft.processId)) {
			toast.error("Укажите процесс: выберите из списка или впишите название");
			return;
		}
		if (unnamedLinked(draft.subprocesses)) {
			toast.error("У подпроцесса со связями нужно название");
			return;
		}
		const readyKey = `${draft.processId}|${draft.anchorSubId}`;
		const cardReady = draft.processMode !== "existing" || !draft.processId || processReadyId === readyKey;
		if (draft.processMode === "existing" && draft.processId && !cardReady) {
			toast.error("Карточка ещё открывается");
			return;
		}
		setSaving(true);
		holdSave.current = true;
		if (saveTimer.current) clearTimeout(saveTimer.current);
		try {
			await inflight.current;
			const payload = {
				...draft,
				initiator,
				processMode: draft.processId && draft.processMode === "existing" ? "existing" : "new",
				unit: draft.unit || unitFor,
				process: cardReady ? {
					...draft.process,
					owner: draft.process.owner || initiator,
					units: [...new Set([...draft.process.units ?? [], draft.unit || unitFor].filter(Boolean))]
				} : {
					...draft.process,
					name: ""
				}
			};
			const saved = await submitAssessment({ data: payload });
			const next = {
				...payload,
				processMode: "existing",
				processId: saved.processId
			};
			draftSeq.current += 1;
			writeSession({
				finished,
				editorOpen: true,
				draft: next
			});
			setDraft(next);
			setEditorOpen(true);
			setProcessReadyId(`${saved.processId}|${payload.anchorSubId}`);
			const stamp = await saveDraft({ data: next }).catch(() => null);
			if (stamp) setSavedAt(stamp.updatedAt);
			await refresh();
			toast.success("Процесс сохранён. Можно продолжить работу со связями.");
		} catch (error) {
			toast.error(messageOf(error));
		} finally {
			holdSave.current = false;
			setSaving(false);
		}
	}
	const node = editingSub ? draft.anchor : draft.process;
	return /* @__PURE__ */ jsxs("div", {
		className: "grid gap-6 pb-24",
		children: [
			/* @__PURE__ */ jsx(PageHeader, {
				kicker: "Одна страница",
				title: "Самооценка",
				lede: "Выберите существующий процесс или укажите название нового. После сохранения можно продолжить работу."
			}),
			/* @__PURE__ */ jsx("p", {
				className: "text-sm text-muted",
				children: savedAt ? `Черновик сохранён ${formatWhen(savedAt)}` : ready ? "Черновик сохраняется автоматически. Для записи в реестр нажмите «Сохранить процесс»." : "Открываем черновик"
			}),
			finished.length ? /* @__PURE__ */ jsx("div", {
				className: "grid gap-2",
				children: finished.map((card, index) => {
					const open = expanded[`${card.processId}:${index}`] ?? false;
					return /* @__PURE__ */ jsxs(Panel, {
						className: "p-4",
						children: [/* @__PURE__ */ jsxs("button", {
							type: "button",
							className: "flex w-full items-center justify-between gap-3 text-left",
							onClick: () => setExpanded((current) => ({
								...current,
								[`${card.processId}:${index}`]: !open
							})),
							children: [/* @__PURE__ */ jsxs("span", { children: [/* @__PURE__ */ jsx("span", {
								className: "block font-medium",
								children: card.title || "Процесс"
							}), /* @__PURE__ */ jsx("span", {
								className: "text-sm text-muted",
								children: "В реестре"
							})] }), /* @__PURE__ */ jsx("span", {
								className: "text-sm text-muted",
								children: open ? "Свернуть" : "Показать"
							})]
						}), open ? /* @__PURE__ */ jsxs("div", {
							className: "mt-3 grid gap-2",
							children: [/* @__PURE__ */ jsx(Link, {
								to: "/processes/$id",
								params: { id: card.processId },
								className: "text-sm underline-offset-2 hover:underline",
								children: "Открыть процесс"
							}), card.riskIds.map((riskId) => /* @__PURE__ */ jsxs(Link, {
								to: "/risks/$id",
								params: { id: riskId },
								className: "text-sm underline-offset-2 hover:underline",
								children: ["Риск ", riskId]
							}, riskId))]
						}) : null]
					}, `${card.processId}:${index}`);
				})
			}) : null,
			/* @__PURE__ */ jsxs(Panel, {
				className: "grid gap-4 p-5",
				children: [/* @__PURE__ */ jsxs("p", {
					className: "text-sm",
					children: ["Заполняет ", /* @__PURE__ */ jsx("span", {
						className: "font-medium",
						children: profileName || draft.initiator || "…"
					})]
				}), /* @__PURE__ */ jsx(Field, {
					label: "Ваше подразделение",
					hint: "Ваше подразделение. Подразделения, участвующие в процессе, укажите ниже.",
					children: units.length ? /* @__PURE__ */ jsxs(SelectInput, {
						value: draft.unit || unitFor,
						onChange: (event) => setDraft({
							...draft,
							unit: event.target.value
						}),
						children: [/* @__PURE__ */ jsx("option", {
							value: "",
							children: "Выберите"
						}), withCurrent(units, draft.unit || unitFor).map((item) => /* @__PURE__ */ jsx("option", { children: item }, item))]
					}) : /* @__PURE__ */ jsx(TextInput, {
						value: draft.unit,
						onChange: (event) => setDraft({
							...draft,
							unit: event.target.value
						})
					})
				})]
			}),
			editorOpen ? /* @__PURE__ */ jsxs(Panel, {
				className: "grid gap-4 p-5",
				children: [
					/* @__PURE__ */ jsxs("div", {
						className: "flex flex-wrap items-end justify-between gap-2",
						children: [/* @__PURE__ */ jsx("h2", {
							className: "text-2xl",
							children: finished.length ? "Следующий процесс" : "Процесс"
						}), finished.length ? /* @__PURE__ */ jsx(Button, {
							variant: "ghost",
							onClick: () => setEditorOpen(false),
							children: "Свернуть, не записывая"
						}) : null]
					}),
					/* @__PURE__ */ jsx(Field, {
						label: "Процесс",
						hint: "Найдите процесс или подпроцесс в реестре либо введите название нового.",
						children: /* @__PURE__ */ jsx(WordPicker, {
							options: choices,
							value: query,
							placeholder: "Начните вводить название",
							onText: onType,
							onPick: choose
						})
					}),
					draft.processMode === "new" ? /* @__PURE__ */ jsx(SimilarNote, {
						query,
						names: allNames,
						pick: true
					}) : null,
					editingSub ? /* @__PURE__ */ jsxs("p", {
						className: "text-sm text-muted",
						children: [
							"Это подпроцесс процесса «",
							draft.process.name || "без названия",
							"». Ниже редактируется выбранный подпроцесс; его место в общей иерархии сохраняется."
						]
					}) : null,
					showWork ? /* @__PURE__ */ jsxs(Fragment, { children: [
						/* @__PURE__ */ jsx(Field, {
							label: "Направление процесса",
							hint: "Область деятельности процесса, например финансы или ИТ. Используется для фильтрации.",
							children: directions.length ? /* @__PURE__ */ jsxs(SelectInput, {
								value: draft.direction,
								onChange: (event) => setDraft({
									...draft,
									direction: event.target.value
								}),
								children: [/* @__PURE__ */ jsx("option", {
									value: "",
									children: "Пока не выбрано"
								}), withCurrent(directions, draft.direction).map((item) => /* @__PURE__ */ jsx("option", { children: item }, item))]
							}) : /* @__PURE__ */ jsx(TextInput, {
								value: draft.direction,
								onChange: (event) => setDraft({
									...draft,
									direction: event.target.value
								})
							})
						}),
						/* @__PURE__ */ jsxs("details", {
							className: "rounded-lg border border-line p-3",
							children: [/* @__PURE__ */ jsx("summary", {
								className: "cursor-pointer text-sm font-medium",
								children: "Карточка"
							}), /* @__PURE__ */ jsxs("div", {
								className: "mt-3 grid gap-3",
								children: [
									/* @__PURE__ */ jsxs("div", {
										className: "grid gap-3 sm:grid-cols-2",
										children: [
											/* @__PURE__ */ jsx(DictInput, {
												label: "Владелец",
												value: node.owner,
												options: employees,
												onChange: (owner) => patchNode({ owner })
											}),
											/* @__PURE__ */ jsx(Field, {
												label: "Персональные данные",
												children: /* @__PURE__ */ jsx(SelectInput, {
													value: node.isPd,
													onChange: (event) => patchNode({ isPd: event.target.value }),
													children: pdOptions.map((item) => /* @__PURE__ */ jsx("option", { children: item }, item))
												})
											}),
											/* @__PURE__ */ jsx(Field, {
												label: "Отметка о технологическом процессе",
												children: /* @__PURE__ */ jsx(SelectInput, {
													value: node.isTp,
													onChange: (event) => patchNode({ isTp: event.target.value }),
													children: withCurrent(tpOptions, node.isTp).map((item) => /* @__PURE__ */ jsx("option", { children: item }, item))
												})
											})
										]
									}),
									/* @__PURE__ */ jsx(Field, {
										label: "Описание",
										children: /* @__PURE__ */ jsx(TextArea, {
											value: node.description,
											onChange: (event) => patchNode({ description: event.target.value })
										})
									}),
									/* @__PURE__ */ jsx(Field, {
										label: "Комментарий",
										children: /* @__PURE__ */ jsx(TextArea, {
											value: node.comment,
											onChange: (event) => patchNode({ comment: event.target.value })
										})
									}),
									editingSub ? null : /* @__PURE__ */ jsxs(Field, {
										label: "Подразделения",
										hint: "Подразделение сверху добавится при записи.",
										children: [/* @__PURE__ */ jsx("div", {
											className: "flex flex-wrap gap-2",
											children: draft.process.units.map((unit) => /* @__PURE__ */ jsxs("button", {
												type: "button",
												className: "rounded-full bg-accent-soft px-3 py-1 text-sm",
												onClick: () => setDraft({
													...draft,
													process: {
														...draft.process,
														units: draft.process.units.filter((item) => item !== unit)
													}
												}),
												children: [unit, " ×"]
											}, unit))
										}), /* @__PURE__ */ jsx(SelectInput, {
											"aria-label": "Подразделение из справочника",
											value: "",
											onChange: (event) => {
												const name = event.target.value;
												if (!name || draft.process.units.includes(name)) return;
												setDraft({
													...draft,
													process: {
														...draft.process,
														units: [...draft.process.units, name]
													}
												});
											},
											children: [/* @__PURE__ */ jsx("option", {
												value: "",
												children: "Добавить из справочника"
											}), units.filter((item) => !draft.process.units.includes(item)).map((item) => /* @__PURE__ */ jsx("option", { children: item }, item))]
										}), /* @__PURE__ */ jsxs("div", {
											className: "mt-2 flex gap-2",
											children: [/* @__PURE__ */ jsx(TextInput, {
												value: unitDraft,
												placeholder: "Подразделение",
												onChange: (event) => setUnitDraft(event.target.value)
											}), /* @__PURE__ */ jsx(Button, {
												variant: "secondary",
												onClick: () => {
													const name = unitDraft.trim();
													if (!name || draft.process.units.includes(name)) return;
													setDraft({
														...draft,
														process: {
															...draft.process,
															units: [...draft.process.units, name]
														}
													});
													setUnitDraft("");
												},
												children: "Добавить"
											})]
										})]
									})
								]
							})]
						}),
						draft.processId ? /* @__PURE__ */ jsx(Button, {
							variant: "secondary",
							onClick: () => setProcessFill(true),
							children: "Дополнить карточку процесса"
						}) : null,
						/* @__PURE__ */ jsx(LinkLanes, {
							heading: editingSub ? "Связи подпроцесса" : "Связи процесса",
							hint: "Разверните нужные разделы. Скрытие раздела не удаляет данные. Для сохранения связи используйте кнопку в её блоке.",
							showAi: !editingSub,
							bundle: {
								assetsIt: draft.assetsIt,
								assetsOs: draft.assetsOs,
								ai: draft.ai,
								risks: draft.risks,
								controls: draft.controls,
								kris: draft.kris
							},
							context,
							onChange: (partial) => setDraft((current) => ({
								...current,
								...partial
							}))
						}),
						/* @__PURE__ */ jsxs("div", {
							className: "grid gap-2",
							children: [
								/* @__PURE__ */ jsx("h2", {
									className: "text-2xl",
									children: "Подпроцессы"
								}),
								/* @__PURE__ */ jsx("p", {
									className: "text-sm text-muted",
									children: "Добавьте подпроцессы на текущем уровне или внутри существующего. В самооценке поддерживается до 32 уровней вложенности."
								}),
								/* @__PURE__ */ jsx(SubTree, {
									nodes: draft.subprocesses,
									depth: 0,
									context,
									owner: draft.initiator,
									onChange: (subprocesses) => setDraft((current) => ({
										...current,
										subprocesses
									}))
								})
							]
						})
					] }) : null
				]
			}) : /* @__PURE__ */ jsx("div", { children: /* @__PURE__ */ jsx(Button, {
				onClick: addAnother,
				children: draftHasWork(draft) ? "Продолжить процесс" : "Добавить ещё процесс"
			}) }),
			editorOpen ? /* @__PURE__ */ jsx("div", {
				className: "sticky bottom-3 z-10 flex justify-end pointer-events-none",
				children: /* @__PURE__ */ jsx(Button, {
					className: "pointer-events-auto shadow",
					onClick: commit,
					disabled: saving || !showWork,
					children: saving ? "Записываем…" : "Сохранить процесс"
				})
			}) : null,
			processFill && draft.processId ? /* @__PURE__ */ jsx(Modal, {
				wide: true,
				open: true,
				title: "Карточка процесса",
				onClose: () => {
					setProcessFill(false);
					void refresh();
				},
				children: /* @__PURE__ */ jsxs("div", { children: [
					/* @__PURE__ */ jsx("p", {
						className: "mb-3 text-sm text-muted",
						children: "Это тот же редактор карточки. Закрытие возвращает к самооценке в этой вкладке."
					}),
					/* @__PURE__ */ jsx(ProcessEditor, { id: draft.processId, stay: true })
				] })
			}) : null
		]
	});
}
function SimilarNote({ query, names, pick }) {
	const hits = similarNames(query, names);
	if (!hits.length) return null;
	const exact = hits.find((name) => fold(name) === fold(query));
	if (exact) return /* @__PURE__ */ jsx("p", {
		className: "text-sm text-danger",
		children: pick ? `Уже есть «${exact}». Выберите эту строку в списке, чтобы не создать вторую запись.` : `Такое название уже есть: «${exact}». Проверьте, что это не та же запись.`
	});
	return /* @__PURE__ */ jsx("p", {
		className: "text-sm text-danger",
		children: pick ? `Похоже на: ${hits.join(", ")}. Если это то же самое, выберите строку в списке.` : `Похоже на: ${hits.join(", ")}. Проверьте, что это не та же запись.`
	});
}
function WordPicker({ value, options, placeholder, onText, onPick }) {
	const [open, setOpen] = useState(false);
	const words = fold(value).split(" ").filter(Boolean);
	const matched = (words.length ? options.filter((item) => {
		const hay = fold(`${item.name} ${item.hint ?? ""}`);
		const nameWords = hay.split(" ").filter((word) => word.length >= 3);
		return words.every((word) => hay.includes(word) || nameWords.some((other) => closeWord(word, other)));
	}) : options).slice(0, 30);
	return /* @__PURE__ */ jsxs("div", {
		className: "relative",
		children: [/* @__PURE__ */ jsx(TextInput, {
			value,
			placeholder,
			onFocus: () => setOpen(true),
			onBlur: () => setTimeout(() => setOpen(false), 150),
			onChange: (event) => {
				onText(event.target.value);
				setOpen(true);
			}
		}), open ? /* @__PURE__ */ jsx("ul", {
			className: "absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-sm border border-line bg-surface shadow",
			children: matched.length ? matched.map((item) => /* @__PURE__ */ jsx("li", { children: /* @__PURE__ */ jsxs("button", {
				type: "button",
				className: "block w-full px-3 py-2 text-left hover:bg-accent-soft",
				onMouseDown: (event) => {
					event.preventDefault();
					onPick(item);
					setOpen(false);
				},
				children: [/* @__PURE__ */ jsx("span", {
					className: "block",
					children: item.name
				}), item.hint ? /* @__PURE__ */ jsx("span", {
					className: "block text-xs text-muted",
					children: item.hint
				}) : null]
			}) }, item.id)) : /* @__PURE__ */ jsx("li", {
				className: "px-3 py-2 text-sm text-muted",
				children: "Совпадений нет. Введённое название будет использовано при сохранении."
			})
		}) : null]
	});
}
const LINK_KINDS = [
	["it", "ИТ-система"],
	["os", "Аутсорс"],
	["ai", "Использование ИИ"],
	["risk", "Риск"],
	["control", "Контроль"],
	["kri", "Индикатор"]
];
function blankLink(kind) {
	if (kind === "it" || kind === "os") return blankAsset();
	if (kind === "ai") return {
		name: "",
		goal: ""
	};
	if (kind === "risk") return {
		...blankRisk(),
		owner: ""
	};
	if (kind === "control") return {
		...blankControl(),
		riskName: ""
	};
	return {
		...blankKri(),
		riskName: ""
	};
}
function bundleKey(kind) {
	if (kind === "it") return "assetsIt";
	if (kind === "os") return "assetsOs";
	if (kind === "ai") return "ai";
	if (kind === "risk") return "risks";
	if (kind === "control") return "controls";
	return "kris";
}
const CHIP_LABEL = {
	it: "ИТ",
	os: "Аутсорс",
	ai: "ИИ",
	risk: "Риски",
	control: "Контроли",
	kri: "Индикаторы"
};
async function persistNew(kind, item, processId) {
	if (kind === "it" || kind === "os") {
		const asset = item;
		return (await saveAsset({ data: {
			id: asset.id || "",
			kind,
			name: asset.name.trim(),
			description: asset.description ?? "",
			owner: asset.owner ?? "",
			isPd: asset.isPd || "Нет",
			isTp: asset.isTp || "Не связан",
			comment: asset.comment ?? ""
		} })).id;
	}
	if (kind === "ai") {
		if (!processId) throw new Error("Сначала запишите процесс: использование ИИ привязывается к уже сохранённому процессу");
		const ai = item;
		return (await saveAi({ data: {
			id: ai.id || "",
			name: ai.name.trim(),
			goal: ai.goal ?? "",
			processId
		} })).id;
	}
	if (kind === "risk") {
		const risk = item;
		return (await saveRisk({ data: {
			id: risk.id || "",
			name: risk.name.trim(),
			description: risk.description,
			owner: risk.owner,
			levelBefore: risk.levelBefore,
			levelAfter: risk.levelAfter,
			comment: risk.comment,
			riskType: risk.riskType,
			status: risk.status,
			unit: risk.unit,
			scope: risk.scope,
			causes: risk.causes,
			eventText: risk.eventText,
			consequences: risk.consequences,
			source: risk.source,
			basis: risk.basis,
			nextReview: risk.nextReview,
			treatment: risk.treatment || ""
		} })).id;
	}
	if (kind === "control") {
		const control = item;
		return (await saveControl({ data: {
			id: control.id || "",
			name: control.name.trim(),
			description: control.description,
			frequency: control.frequency,
			executor: control.executor,
			source: control.source,
			comment: control.comment,
			controlType: control.controlType,
			goal: control.goal,
			procedureText: control.procedureText,
			coverage: control.coverage,
			owner: control.owner,
			reviewer: control.reviewer,
			automation: control.automation,
			actionKind: control.actionKind,
			triggerText: control.triggerText,
			exceptionRule: control.exceptionRule,
			evidence: control.evidence,
			evidencePlace: control.evidencePlace,
			deviationAction: control.deviationAction,
			implStatus: control.implStatus,
			basis: control.basis
		} })).id;
	}
	const kri = item;
	return (await saveKri({ data: {
		id: kri.id || "",
		name: kri.name.trim(),
		metric: kri.metric,
		frequency: kri.frequency,
		owner: kri.owner,
		source: kri.source,
		indicators: kri.indicators,
		comment: kri.comment,
		kriType: kri.kriType
	} })).id;
}
function sealRow(kind, option) {
	const base = {
		...blankLink(kind),
		...option,
		id: option.id,
		name: option.name,
		locked: true
	};
	if (kind === "it" || kind === "os") {
		base.isPd = option.isPd || "Нет";
		base.isTp = option.isTp || "Не связан";
		base.description = option.description || "";
		base.owner = option.owner || "";
		base.comment = option.comment || "";
	}
	if (kind === "risk") {
		base.levelBefore = option.levelBefore || "Не оценено";
		base.levelAfter = option.levelAfter || "Не оценено";
		base.status = option.status || "Черновик";
		base.riskType = option.riskType || "";
		base.treatment = option.treatment || "";
		base.description = option.description || "";
		base.owner = option.owner || "";
		base.causes = option.causes || "";
		base.consequences = option.consequences || "";
	}
	if (kind === "control") {
		base.controlType = option.controlType || "";
		base.frequency = option.frequency || "";
		base.executor = option.executor || "";
		base.description = option.description || "";
	}
	if (kind === "kri") {
		base.metric = option.metric || "";
		base.kriType = option.kriType || "";
		base.frequency = option.frequency || "";
		base.owner = option.owner || "";
		base.indicators = option.indicators || "";
	}
	return base;
}
function glanceLines(kind, item) {
	if (kind === "it" || kind === "os") return [
		item.description || "Описание не указано.",
		[item.owner && `Владелец: ${item.owner}`, `ПДн: ${item.isPd || "—"}`, `ТП: ${item.isTp || "—"}`].filter(Boolean).join(" · "),
		item.comment || ""
	].filter(Boolean);
	if (kind === "risk") return [
		item.description || "Описание не указано.",
		`Тип: ${item.riskType || "не указан"}`,
		`Способ работы с риском: ${treatmentTitle(item.treatment || "") || "не выбран"}`,
		`Владелец: ${item.owner || "не указан"}`,
		`До мер: ${item.levelBefore || "—"} · после: ${item.levelAfter || "—"} · ${item.status || "без статуса"}`,
		item.causes ? `Причины: ${item.causes}` : "",
		item.consequences ? `Последствия: ${item.consequences}` : ""
	].filter(Boolean);
	if (kind === "control") return [
		item.description || "Описание не указано.",
		[item.controlType, item.frequency, item.executor].filter(Boolean).join(" · ") || "Тип, периодичность и исполнитель не заполнены.",
		item.riskName ? `К риску: ${item.riskName}` : "Ко всем рискам этого блока"
	];
	if (kind === "kri") return [
		[item.metric, item.kriType, item.frequency, item.owner].filter(Boolean).join(" · ") || "Метрика и владелец не заполнены.",
		item.indicators || "",
		item.riskName ? `К риску: ${item.riskName}` : "Ко всем рискам этого блока"
	].filter(Boolean);
	return [item.goal || "Цель не указана."];
}
function FrozenGlance({ kind, item }) {
	return /* @__PURE__ */ jsxs("div", {
		className: "grid gap-1 rounded-sm bg-accent-soft/50 px-3 py-2 text-sm",
		children: [glanceLines(kind, item).map((line, index) => /* @__PURE__ */ jsx("p", { children: line }, `${index}-${line}`)), /* @__PURE__ */ jsx("p", {
			className: "text-xs text-muted",
			children: "Данные существующей записи доступны для просмотра. Для изменения откройте её карточку."
		})]
	});
}
function LinkLanes({ heading, hint, showAi, bundle, context, onChange }) {
	const kinds = LINK_KINDS.filter((item) => showAi || item[0] !== "ai");
	const [hidden, setHidden] = useState([]);
	const [savingKey, setSavingKey] = useState("");
	const [fill, setFill] = useState(null);
	const bundleRef = useRef(bundle);
	const onChangeRef = useRef(onChange);
	bundleRef.current = bundle;
	onChangeRef.current = onChange;
	const riskNames = bundle.risks.map((item) => item.name).filter(Boolean);
	function optionsFor(kind) {
		if (kind === "it") return context.catalog.it;
		if (kind === "os") return context.catalog.os;
		if (kind === "risk") return context.catalog.risks;
		if (kind === "control") return context.catalog.controls;
		if (kind === "kri") return context.catalog.kris;
		return [];
	}
	function read(kind) {
		return bundleRef.current[bundleKey(kind)];
	}
	function write(kind, items) {
		onChangeRef.current({ [bundleKey(kind)]: items });
	}
	function exactId(kind, name) {
		const hits = optionsFor(kind).filter((item) => fold(item.name) === fold(name));
		return hits.length === 1 ? hits[0].id : "";
	}
	async function saveAll(kind, index) {
		const item = read(kind)[index];
		if (!item?.name?.trim()) {
			toast.error("Укажите название");
			return;
		}
		const knownId = item.id || exactId(kind, item.name);
		const locked = item.locked !== false && knownId;
		if (!context.processId) {
			if (locked) {
				toast.success("Связь добавлена в черновик. Сохраните процесс, чтобы записать её в реестр.");
				return;
			}
		}
		if (context.processId && context.requireSub && !context.subprocessId) {
			toast.success("Связь сохранена в черновике. Нажмите «Сохранить процесс», чтобы записать её вместе с подпроцессом.");
			return;
		}
		setSavingKey(`${kind}:${index}`);
		try {
			let id = knownId;
			if (!locked) {
				id = await persistNew(kind, { ...item, id: knownId || "" }, context.processId);
				write(kind, read(kind).map((row, rowIndex) => rowIndex === index ? { ...row, id, locked: true } : row));
			}
			if (!context.processId) {
				await context.refresh();
				toast.success("Связь сохранена в черновике. Для записи в реестр нажмите «Сохранить процесс».");
				return;
			}
			const subprocessId = context.subprocessId || "";
			if (kind === "it" || kind === "os") {
				await linkAsset({ data: { kind, assetId: id, name: "", processId: context.processId, subprocessId } });
			} else if (kind === "ai") {
				await saveAi({ data: { id: item.id || id, name: item.name.trim(), goal: item.goal ?? "", processId: context.processId } });
			} else if (kind === "risk") {
				await linkRiskProcess({ data: { riskId: id, processId: context.processId, subprocessId } });
			} else if (kind === "control" || kind === "kri") {
				const names = item.riskName ? [item.riskName] : read("risk").map((risk) => risk.name).filter(Boolean);
				const riskIds = [];
				for (const name of names) {
					const known = context.catalog.risks.find((risk) => fold(risk.name) === fold(name));
					const fromDraft = read("risk").find((risk) => fold(risk.name) === fold(name));
					let riskId = fromDraft?.id || known?.id || "";
					if (!riskId && fromDraft) riskId = await persistNew("risk", fromDraft, context.processId);
					if (riskId) riskIds.push(riskId);
				}
				if (!riskIds.length) throw new Error("Сначала укажите риск в этом же блоке");
				for (const riskId of riskIds) {
					if (kind === "control") {
						await linkControlToRisk({ data: { riskId, controlId: id, name: "", description: "", controlType: "", frequency: "", executor: "", source: "", comment: "" } });
					} else {
						await linkKriToRisk({ data: { riskId, kriId: id, name: "", metric: "", kriType: "", frequency: "", owner: "", source: "", indicators: "", comment: "" } });
					}
				}
			}
			await context.refresh();
			toast.success("Сохранено. Процесс остаётся открытым.");
		} catch (error) {
			toast.error(messageOf(error));
		} finally {
			setSavingKey("");
		}
	}
	async function saveCard(kind, index) {
		const item = read(kind)[index];
		if (!item?.name.trim()) {
			toast.error("Укажите название");
			return;
		}
		const knownId = item.id || exactId(kind, item.name);
		if (item.locked !== false && knownId) {
			toast.success("Карточка уже в реестре. Чтобы привязать её, нажмите «Сохранить связь».");
			return;
		}
		const key = `${kind}:${index}`;
		setSavingKey(key);
		try {
			const id = await persistNew(kind, { ...item, id: knownId || "" }, context.processId);
			write(kind, read(kind).map((row, rowIndex) => rowIndex === index ? {
				...row,
				id,
				locked: true
			} : row));
			await context.refresh();
			toast.success(knownId ? "Карточка обновлена" : "Карточка в реестре");
		} catch (error) {
			toast.error(messageOf(error));
		} finally {
			setSavingKey("");
		}
	}
	async function saveLink(kind, index) {
		const item = read(kind)[index];
		if (!item?.name?.trim()) {
			toast.error("Укажите название");
			return;
		}
		if (!context.processId) {
			toast.success("Связь сохранена в черновике. Для записи в реестр нажмите «Сохранить процесс».");
			return;
		}
		if (context.requireSub && !context.subprocessId) {
			toast.success("Связь сохранена в черновике. Нажмите «Сохранить процесс», чтобы записать её вместе с подпроцессом.");
			return;
		}
		const key = `link:${kind}:${index}`;
		setSavingKey(key);
		try {
			let id = item.id || exactId(kind, item.name);
			if (!id) {
				id = await persistNew(kind, item, context.processId);
				write(kind, read(kind).map((row, rowIndex) => rowIndex === index ? { ...row, id, locked: true } : row));
			}
			const subprocessId = context.subprocessId || "";
			if (kind === "it" || kind === "os") {
				await linkAsset({ data: { kind, assetId: id, name: "", processId: context.processId, subprocessId } });
			} else if (kind === "ai") {
				await saveAi({ data: { id: item.id || id, name: item.name.trim(), goal: item.goal ?? "", processId: context.processId } });
			} else if (kind === "risk") {
				await linkRiskProcess({ data: { riskId: id, processId: context.processId, subprocessId } });
			} else if (kind === "control" || kind === "kri") {
				const names = item.riskName ? [item.riskName] : read("risk").map((risk) => risk.name).filter(Boolean);
				const riskIds = [];
				for (const name of names) {
					const known = context.catalog.risks.find((risk) => fold(risk.name) === fold(name));
					const fromDraft = read("risk").find((risk) => fold(risk.name) === fold(name));
					let riskId = fromDraft?.id || known?.id || "";
					if (!riskId && fromDraft) riskId = await persistNew("risk", fromDraft, context.processId);
					if (riskId) riskIds.push(riskId);
				}
				if (!riskIds.length) throw new Error("Сначала укажите риск в этом же блоке");
				for (const riskId of riskIds) {
					if (kind === "control") {
						await linkControlToRisk({ data: { riskId, controlId: id, name: "", description: "", controlType: "", frequency: "", executor: "", source: "", comment: "" } });
					} else {
						await linkKriToRisk({ data: { riskId, kriId: id, name: "", metric: "", kriType: "", frequency: "", owner: "", source: "", indicators: "", comment: "" } });
					}
				}
			}
			await context.refresh();
			toast.success("Связь сохранена. Процесс остаётся открытым.");
		} catch (error) {
			toast.error(messageOf(error));
		} finally {
			setSavingKey("");
		}
	}
	function patchAt(kind, index, partial) {
		const current = read(kind);
		write(kind, (current.length ? current : [blankLink(kind)]).map((row, rowIndex) => rowIndex === index ? {
			...row,
			...partial
		} : row));
	}
	return /* @__PURE__ */ jsxs("section", {
		className: "grid gap-4",
		children: [
			/* @__PURE__ */ jsxs("div", { children: [/* @__PURE__ */ jsx("h3", {
				className: "text-lg",
				children: heading
			}), /* @__PURE__ */ jsx("p", {
				className: "text-sm text-muted",
				children: hint
			})] }),
			/* @__PURE__ */ jsx("div", {
				className: "flex flex-wrap gap-2",
				role: "group",
				"aria-label": "Какие блоки связей показывать",
				children: kinds.map(([kind]) => {
					const off = hidden.includes(kind);
					return /* @__PURE__ */ jsx("button", {
						type: "button",
						"aria-pressed": !off,
						className: off ? "rounded-full border border-line px-3 py-1 text-sm text-muted" : "rounded-full bg-accent-soft px-3 py-1 text-sm",
						onClick: () => setHidden((current) => current.includes(kind) ? current.filter((item) => item !== kind) : [...current, kind]),
						children: off ? `${CHIP_LABEL[kind]} скрыт` : CHIP_LABEL[kind]
					}, kind);
				})
			}),
			kinds.filter(([kind]) => !hidden.includes(kind)).map(([kind, label]) => /* @__PURE__ */ jsx(Lane, {
				label,
				items: bundle[bundleKey(kind)],
				blank: () => blankLink(kind),
				options: optionsFor(kind),
				seal: (option) => sealRow(kind, option),
				onChange: (items) => write(kind, items),
				extra: (item, _patch, index) => {
					const known = Boolean(item.id) || Boolean(exactId(kind, item.name));
					const locked = item.locked !== false && known;
					const busy = savingKey === `${kind}:${index}` || savingKey === `link:${kind}:${index}`;
					return /* @__PURE__ */ jsxs("div", {
						className: "grid gap-2",
						children: [
							locked ? /* @__PURE__ */ jsx(FrozenGlance, { kind, item }) : /* @__PURE__ */ jsxs(Fragment, { children: [
								kind === "it" || kind === "os" ? /* @__PURE__ */ jsx(AssetDetails, {
									item,
									context,
									onChange: (partial) => patchAt(kind, index, partial)
								}) : null,
								kind === "ai" ? /* @__PURE__ */ jsx(Field, {
									label: "Цель",
									children: /* @__PURE__ */ jsx(TextArea, {
										value: item.goal,
										onChange: (event) => patchAt(kind, index, { goal: event.target.value })
									})
								}) : null,
								kind === "risk" ? /* @__PURE__ */ jsx(RiskDetails, {
									risk: item,
									context,
									onChange: (partial) => patchAt(kind, index, partial)
								}) : null,
								kind === "control" ? /* @__PURE__ */ jsx(ControlDetails, {
									control: item,
									riskNames,
									context,
									onChange: (partial) => patchAt(kind, index, partial)
								}) : null,
								kind === "kri" ? /* @__PURE__ */ jsx(KriDetails, {
									kri: item,
									riskNames,
									onChange: (partial) => patchAt(kind, index, partial)
								}) : null
							] }),
							/* @__PURE__ */ jsxs("div", {
								className: "flex flex-wrap gap-2",
								children: [
									/* @__PURE__ */ jsx(Button, {
										disabled: busy,
										onClick: () => void saveAll(kind, index),
										children: busy ? "Сохраняем…" : "Сохранить"
									}),
									item.name?.trim() && kind !== "ai" ? /* @__PURE__ */ jsx(Button, {
										variant: "secondary",
										onClick: () => setFill({
											kind,
											index,
											id: item.id || exactId(kind, item.name),
											name: item.name,
											snapshot: { ...item }
										}),
										children: (item.id || exactId(kind, item.name)) ? "Дополнить" : "Заполнить"
									}) : null,
									locked ? /* @__PURE__ */ jsx(Button, {
										variant: "ghost",
										onClick: () => patchAt(kind, index, { locked: false, id: item.id || exactId(kind, item.name) }),
										children: "Внести изменения"
									}) : null
								]
							})
						]
					});
				}
			}, kind)),
			fill ? /* @__PURE__ */ jsx(AssessFill, {
				fill,
				context,
				riskNames,
				onClose: () => {
					setFill(null);
					void context.refresh();
				},
				onDraft: (partial) => patchAt(fill.kind, fill.index, partial)
			}) : null
		]
	});
}
function AssessFill({ fill, context, riskNames, onClose, onDraft }) {
	const [local, setLocal] = useState(fill.snapshot);
	const [busy, setBusy] = useState(false);
	const draftOnly = !fill.id;
	const canonicalRisk = fill.kind === "risk" && Boolean(fill.id);
	function patchLocal(partial) {
		setLocal((row) => ({ ...row, ...partial }));
	}
	return /* @__PURE__ */ jsx(Modal, {
		wide: true,
		open: true,
		title: draftOnly ? "Черновик в этой самооценке" : "Дополнить карточку",
		onClose,
		children: canonicalRisk ? /* @__PURE__ */ jsxs("div", { children: [
			/* @__PURE__ */ jsx("p", {
				className: "mb-3 text-sm text-muted",
				children: "Открыт общий редактор риска. Новая вкладка не создаётся, пустая карточка для просмотра не заводится."
			}),
			/* @__PURE__ */ jsx(RiskEditor, { id: fill.id })
		] }) : /* @__PURE__ */ jsxs("div", {
			className: "grid gap-3",
			children: [
				/* @__PURE__ */ jsx("p", {
					className: "text-sm text-muted",
					children: draftOnly
						? "Этой записи ещё нет в реестре. Сохранение оставляет её в черновике самооценки и не создаёт пустую постоянную карточку."
						: "Правки пишутся в ту же карточку. Завершение самооценки остаётся отдельной командой."
				}),
				missingLine(fill.kind, local),
				fill.kind === "risk" ? /* @__PURE__ */ jsx(RiskDetails, { risk: local, context, onChange: patchLocal }) : null,
				fill.kind === "it" || fill.kind === "os" ? /* @__PURE__ */ jsx(AssetDetails, { item: local, context, onChange: patchLocal }) : null,
				fill.kind === "control" ? /* @__PURE__ */ jsx(ControlDetails, { control: local, riskNames, context, onChange: patchLocal }) : null,
				fill.kind === "kri" ? /* @__PURE__ */ jsx(KriDetails, { kri: local, riskNames, onChange: patchLocal }) : null,
				/* @__PURE__ */ jsxs("div", {
					className: "flex flex-wrap gap-2",
					children: [
						/* @__PURE__ */ jsx(Button, {
							disabled: busy,
							onClick: async () => {
								setBusy(true);
								try {
									onDraft({ ...local, id: fill.id || local.id || "" });
									if (!draftOnly) {
										await persistNew(fill.kind, { ...local, id: fill.id }, context.processId);
										toast.success("Карточка обновлена");
									} else toast.success("Черновик самооценки обновлён. В реестр он попадёт при сохранении процесса.");
									onClose();
								} catch (error) {
									toast.error(messageOf(error));
								} finally {
									setBusy(false);
								}
							},
							children: draftOnly ? "Сохранить в черновик" : "Сохранить"
						}),
						/* @__PURE__ */ jsx(Button, { variant: "secondary", onClick: onClose, children: "Отмена" })
					]
				})
			]
		})
	});
}
function missingLine(kind, item) {
	const gaps = [];
	if (kind !== "ai" && !String(item.owner || item.executor || "").trim()) gaps.push("владелец");
	if (kind === "control" && !String(item.frequency || "").trim()) gaps.push("периодичность");
	if (kind === "kri" && !String(item.metric || "").trim()) gaps.push("метрика");
	if (!gaps.length) return null;
	return /* @__PURE__ */ jsx("p", { className: "text-sm text-danger", children: `Не заполнено: ${gaps.join(", ")}.` });
}
function Lane({ label, items, blank, options, seal, onChange, extra }) {
	const phantom = items.length === 0;
	const rows = phantom ? [blank()] : items;
	function commit(index, partial) {
		onChange((phantom ? [blank()] : items.slice()).map((row, rowIndex) => rowIndex === index ? {
			...row,
			...partial
		} : row));
	}
	return /* @__PURE__ */ jsxs("div", {
		className: "grid gap-2",
		children: [/* @__PURE__ */ jsxs("div", {
			className: "flex items-center justify-between gap-2",
			children: [/* @__PURE__ */ jsx("h4", {
				className: "font-medium",
				children: label
			}), /* @__PURE__ */ jsx(Button, {
				variant: "ghost",
				onClick: () => onChange([...phantom ? [blank()] : items, blank()]),
				children: "+ ещё"
			})]
		}), rows.map((row, index) => /* @__PURE__ */ jsxs("div", {
			className: "grid gap-2 rounded-lg border border-line p-3",
			children: [/* @__PURE__ */ jsxs("div", {
				className: "flex items-start gap-2",
				children: [/* @__PURE__ */ jsx("div", {
					className: "min-w-0 flex-1",
					children: /* @__PURE__ */ jsx(WordPicker, {
						value: row.name,
						placeholder: "Из списка или своё название",
						options,
						onText: (name) => {
							const exact = options.filter((item) => fold(item.name) === fold(name));
							if (seal && exact.length === 1) {
								commit(index, seal(exact[0]));
								return;
							}
							commit(index, {
								name,
								id: "",
								locked: false
							});
						},
						onPick: (option) => commit(index, seal ? seal(option) : {
							name: option.name,
							id: option.id,
							locked: true
						})
					})
				}), phantom ? null : /* @__PURE__ */ jsx(Button, {
					variant: "ghost",
					onClick: () => onChange(items.filter((_, rowIndex) => rowIndex !== index)),
					children: "Убрать"
				})]
			}), row.name.trim() && extra ? extra(row, (partial) => commit(index, partial), index) : null]
		}, `${label}-${index}`))]
	});
}
function AssetDetails({ item, context, onChange }) {
	const pd = withCurrent(dictValues(context.dict, "pd").length ? dictValues(context.dict, "pd") : ["Нет", "Да"], item.isPd);
	const tp = withCurrent(dictValues(context.dict, "tp").length ? dictValues(context.dict, "tp") : ["Не связан"], item.isTp);
	return /* @__PURE__ */ jsxs("details", { children: [/* @__PURE__ */ jsx("summary", {
		className: "cursor-pointer text-sm font-medium",
		children: "Подробнее"
	}), /* @__PURE__ */ jsxs("div", {
		className: "mt-2 grid gap-2",
		children: [
			/* @__PURE__ */ jsx(Field, {
				label: "Описание",
				children: /* @__PURE__ */ jsx(TextArea, {
					value: item.description,
					onChange: (event) => onChange({ description: event.target.value })
				})
			}),
			/* @__PURE__ */ jsx(DictInput, {
				label: "Владелец",
				value: item.owner,
				options: context.employees,
				onChange: (owner) => onChange({ owner })
			}),
			/* @__PURE__ */ jsx(Field, {
				label: "Персональные данные",
				children: /* @__PURE__ */ jsx(SelectInput, {
					value: item.isPd,
					onChange: (event) => onChange({ isPd: event.target.value }),
					children: pd.map((option) => /* @__PURE__ */ jsx("option", { children: option }, option))
				})
			}),
			/* @__PURE__ */ jsx(Field, {
				label: "Отметка о технологическом процессе",
				children: /* @__PURE__ */ jsx(SelectInput, {
					value: item.isTp,
					onChange: (event) => onChange({ isTp: event.target.value }),
					children: tp.map((option) => /* @__PURE__ */ jsx("option", { children: option }, option))
				})
			}),
			/* @__PURE__ */ jsx(Field, {
				label: "Комментарий",
				children: /* @__PURE__ */ jsx(TextArea, {
					value: item.comment,
					onChange: (event) => onChange({ comment: event.target.value })
				})
			})
		]
	})] });
}
function RiskDetails({ risk, context, onChange }) {
	const statuses = withCurrent(dictValues(context.dict, "status").length ? dictValues(context.dict, "status") : [...STATUSES], risk.status);
	const types = dictValues(context.dict, "risk_type");
	return /* @__PURE__ */ jsxs("div", {
		className: "grid gap-2",
		children: [
			/* @__PURE__ */ jsx(Field, {
				label: "Описание",
				children: /* @__PURE__ */ jsx(TextArea, {
					value: risk.description,
					onChange: (event) => onChange({ description: event.target.value })
				})
			}),
			/* @__PURE__ */ jsx(DictInput, {
				label: "Тип риска",
				hint: "Выберите тип из списка или введите новый. Новый тип добавится в справочник при сохранении.",
				value: risk.riskType || "",
				options: types,
				onChange: (riskType) => onChange({ riskType })
			}),
			/* @__PURE__ */ jsx(TreatmentChoice, {
				value: risk.treatment || "",
				onChange: (treatment) => onChange({ treatment })
			}),
			/* @__PURE__ */ jsxs("div", {
				className: "grid gap-2 sm:grid-cols-2",
				children: [/* @__PURE__ */ jsx(Field, {
					label: "Уровень до",
					children: /* @__PURE__ */ jsx(SelectInput, {
						value: risk.levelBefore,
						onChange: (event) => onChange({ levelBefore: event.target.value }),
						children: withCurrent(context.levels, risk.levelBefore).map((level) => /* @__PURE__ */ jsx("option", { children: level }, level))
					})
				}), /* @__PURE__ */ jsx(Field, {
					label: "Уровень после",
					children: /* @__PURE__ */ jsx(SelectInput, {
						value: risk.levelAfter,
						onChange: (event) => onChange({ levelAfter: event.target.value }),
						children: withCurrent(context.levels, risk.levelAfter).map((level) => /* @__PURE__ */ jsx("option", { children: level }, level))
					})
				})]
			}),
			/* @__PURE__ */ jsx(DictInput, {
				label: "Владелец",
				value: risk.owner,
				options: context.employees,
				onChange: (owner) => onChange({ owner })
			}),
			/* @__PURE__ */ jsx(Field, {
				label: "Статус",
				children: /* @__PURE__ */ jsx(SelectInput, {
					value: risk.status,
					onChange: (event) => onChange({ status: event.target.value }),
					children: statuses.map((item) => /* @__PURE__ */ jsx("option", { children: item }, item))
				})
			}),
			/* @__PURE__ */ jsx(Field, {
				label: "Причины",
				children: /* @__PURE__ */ jsx(TextArea, {
					value: risk.causes,
					onChange: (event) => onChange({ causes: event.target.value })
				})
			}),
			/* @__PURE__ */ jsx(Field, {
				label: "Последствия",
				children: /* @__PURE__ */ jsx(TextArea, {
					value: risk.consequences,
					onChange: (event) => onChange({ consequences: event.target.value })
				})
			})
		]
	});
}
function ControlDetails({ control, riskNames, context, onChange }) {
	return /* @__PURE__ */ jsxs("div", {
		className: "grid gap-2",
		children: [/* @__PURE__ */ jsx(Field, {
			label: "К риску",
			hint: "Оставьте пустым, если контроль относится ко всем рискам, которые указаны здесь.",
			children: /* @__PURE__ */ jsxs(SelectInput, {
				value: control.riskName,
				onChange: (event) => onChange({ riskName: event.target.value }),
				children: [/* @__PURE__ */ jsx("option", {
					value: "",
					children: "Ко всем рискам здесь"
				}), riskNames.map((name) => /* @__PURE__ */ jsx("option", { children: name }, name))]
			})
		}), /* @__PURE__ */ jsxs("details", { children: [/* @__PURE__ */ jsx("summary", {
			className: "cursor-pointer text-sm font-medium",
			children: "Подробнее"
		}), /* @__PURE__ */ jsxs("div", {
			className: "mt-2 grid gap-2",
			children: [
				/* @__PURE__ */ jsx(Field, {
					label: "Описание",
					children: /* @__PURE__ */ jsx(TextArea, {
						value: control.description,
						onChange: (event) => onChange({ description: event.target.value })
					})
				}),
				/* @__PURE__ */ jsx(DictInput, {
					label: "Тип",
					value: control.controlType,
					options: dictValues(context.dict, "control_type"),
					onChange: (controlType) => onChange({ controlType })
				}),
				/* @__PURE__ */ jsx(DictInput, {
					label: "Периодичность",
					value: control.frequency,
					options: dictChoices(context.dict, "frequency", control.frequency, context.aliases),
					onChange: (frequency) => onChange({ frequency })
				}),
				/* @__PURE__ */ jsx(DictInput, {
					label: "Исполнитель",
					value: control.executor,
					options: context.employees,
					onChange: (executor) => onChange({ executor })
				})
			]
		})] })]
	});
}
function KriDetails({ kri, riskNames, onChange }) {
	return /* @__PURE__ */ jsxs("div", {
		className: "grid gap-2",
		children: [/* @__PURE__ */ jsx(Field, {
			label: "К риску",
			hint: "Оставьте пустым, если индикатор относится ко всем рискам, которые указаны здесь.",
			children: /* @__PURE__ */ jsxs(SelectInput, {
				value: kri.riskName,
				onChange: (event) => onChange({ riskName: event.target.value }),
				children: [/* @__PURE__ */ jsx("option", {
					value: "",
					children: "Ко всем рискам здесь"
				}), riskNames.map((name) => /* @__PURE__ */ jsx("option", { children: name }, name))]
			})
		}), /* @__PURE__ */ jsxs("details", { children: [/* @__PURE__ */ jsx("summary", {
			className: "cursor-pointer text-sm font-medium",
			children: "Подробнее"
		}), /* @__PURE__ */ jsxs("div", {
			className: "mt-2 grid gap-2",
			children: [/* @__PURE__ */ jsx(Field, {
				label: "Метрика",
				children: /* @__PURE__ */ jsx(TextInput, {
					value: kri.metric,
					onChange: (event) => onChange({ metric: event.target.value })
				})
			}), /* @__PURE__ */ jsx(Field, {
				label: "Пороги",
				children: /* @__PURE__ */ jsx(TextArea, {
					value: kri.indicators,
					onChange: (event) => onChange({ indicators: event.target.value })
				})
			})]
		})] })]
	});
}
function SubTree({ nodes, depth, context, owner, onChange }) {
	const phantom = nodes.length === 0;
	const rows = phantom ? [blankSubprocess()] : nodes;
	const nodesRef = useRef(nodes);
	const onChangeRef = useRef(onChange);
	nodesRef.current = nodes;
	onChangeRef.current = onChange;
	function update(index, partial) {
		const current = nodesRef.current;
		const base = current.length ? current : [blankSubprocess()];
		onChangeRef.current(base.map((row, rowIndex) => rowIndex === index ? {
			...row,
			...partial
		} : row));
	}
	return /* @__PURE__ */ jsxs("div", {
		className: depth ? "ml-3 grid gap-3 border-l border-line pl-3" : "grid gap-3",
		children: [rows.map((sub, index) => /* @__PURE__ */ jsxs("article", {
			className: "grid gap-3",
			children: [/* @__PURE__ */ jsxs("div", {
				className: "flex items-start gap-2",
				children: [/* @__PURE__ */ jsxs("div", {
					className: "min-w-0 flex-1",
					children: [/* @__PURE__ */ jsx(Field, {
						label: depth ? "Подпроцесс внутри" : "Подпроцесс",
						children: /* @__PURE__ */ jsx(TextInput, {
							value: sub.name,
							placeholder: "Название",
							onChange: (event) => update(index, {
								name: event.target.value,
								id: sub.id && event.target.value === sub.name ? sub.id : ""
							})
						})
					}), /* @__PURE__ */ jsx(SimilarNote, {
						query: sub.name,
						names: sub.id ? context.names.filter((name) => fold(name) !== fold(sub.name)) : context.names
					})]
				}), phantom ? null : /* @__PURE__ */ jsx(Button, {
					variant: "ghost",
					onClick: () => onChange(nodes.filter((_, rowIndex) => rowIndex !== index)),
					children: "Убрать"
				})]
			}), sub.name.trim() ? /* @__PURE__ */ jsxs("details", {
				className: "rounded-sm border border-line px-3 py-2",
				children: [/* @__PURE__ */ jsx("summary", {
					className: "cursor-pointer text-sm font-medium",
					children: "Связи и вложенные"
				}), /* @__PURE__ */ jsxs("div", {
					className: "mt-3 grid gap-3",
					children: [/* @__PURE__ */ jsxs("details", { children: [/* @__PURE__ */ jsx("summary", {
					className: "cursor-pointer text-sm font-medium",
					children: "Карточка"
				}), /* @__PURE__ */ jsxs("div", {
					className: "mt-2 grid gap-2",
					children: [/* @__PURE__ */ jsx(Field, {
						label: "Описание",
						children: /* @__PURE__ */ jsx(TextArea, {
							value: sub.description,
							onChange: (event) => update(index, { description: event.target.value })
						})
					}), /* @__PURE__ */ jsx(DictInput, {
						label: "Владелец",
						value: sub.owner,
						options: context.employees,
						onChange: (next) => update(index, { owner: next })
					})]
				})] }),
				/* @__PURE__ */ jsx(LinkLanes, {
					heading: "Связи",
					hint: "Нажмите «Сохранить связь». Для нового подпроцесса затем сохраните весь процесс.",
					showAi: false,
					bundle: {
						assetsIt: sub.assetsIt,
						assetsOs: sub.assetsOs,
						ai: [],
						risks: sub.risks,
						controls: sub.controls,
						kris: sub.kris
					},
					context: {
						...context,
						subprocessId: sub.id || "",
						requireSub: true
					},
					onChange: (partial) => {
						const { ai: _ai, ...rest } = partial;
						update(index, rest);
					}
				}),
				/* @__PURE__ */ jsx(SubTree, {
					nodes: sub.subprocesses,
					depth: depth + 1,
					context,
					owner,
					onChange: (subprocesses) => update(index, { subprocesses })
				})]
				})]
			}) : null]
		}, sub.id || `d${depth}-${index}`)), /* @__PURE__ */ jsx("div", { children: /* @__PURE__ */ jsx(Button, {
			variant: "secondary",
			onClick: () => onChange([...phantom ? [{
				...blankSubprocess(),
				owner
			}] : nodes, {
				...blankSubprocess(),
				owner
			}]),
			children: "+ ещё подпроцесс"
		}) })]
	});
}

export { AssessWizard, peekAssessmentDraft };

