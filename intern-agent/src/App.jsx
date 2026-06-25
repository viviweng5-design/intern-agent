import { useState, useRef, useEffect } from "react";

const PRIORITIES = ["🔴 紧急重要","🟡 重要不紧急","🟠 紧急不重要","⚪ 不紧急不重要"];

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function yesterdayKey() {
  const d = new Date(); d.setDate(d.getDate()-1);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function tomorrowKey() {
  const d = new Date(); d.setDate(d.getDate()+1);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function todayDisplay() {
  return new Date().toLocaleDateString("zh-CN",{year:"numeric",month:"long",day:"numeric",weekday:"short"});
}
function nowMins() { const n=new Date(); return n.getHours()*60+n.getMinutes(); }
function timeToMins(t) { const [h,m]=(t||"0:0").split(":").map(Number); return h*60+m; }

function buildPrompt(logs, pitfalls) {
  const logsText = logs.length===0 ? "暂无历史记录" :
    logs.map(l=>`【${l.key}】任务：${l.tasks.map(t=>`${t.priority}${t.text}(${t.status}${t.ddl?",DDL:"+t.ddl:""})`).join("、")||"无"}\n复盘：${l.review||"无"}`).join("\n\n");
  const pitfallText = pitfalls.length===0 ? "暂无踩坑记录" :
    pitfalls.map((p,i)=>`${i+1}. 问题：${p.problem}\n解决：${p.solution}\n习惯：${p.habit}`).join("\n\n");
  return `你是一个专为实习生设计的职场成长助手，像靠谱的前辈：接地气、不评判、偶尔幽默，用中文回复。

【历史工作记录】
${logsText}

【踩坑本】
${pitfallText}

规则：
1. 若用户描述的问题和踩坑本有相似，必须主动指出："你之前也遇到过类似情况..."
2. 复盘引导：完成了什么→卡点在哪→明天最重要一件事→需要汇报领导吗
3. 任务预演：分析任务可能遇到的问题、推进建议、需提前确认的点
4. 汇报进展：帮用户组织简洁有力的汇报语言
5. 发现新踩坑时，回复末尾加：[PITFALL]问题::解决方案::习惯建议[/PITFALL]`;
}

function extractPitfall(text) {
  const m = text.match(/\[PITFALL\]([\s\S]*?)\[\/PITFALL\]/);
  if (!m) return null;
  const parts = m[1].split("::");
  if (parts.length < 3) return null;
  return { problem:parts[0].trim(), solution:parts[1].trim(), habit:parts[2].trim(), date:todayKey() };
}
function cleanReply(text) { return text.replace(/\[PITFALL\][\s\S]*?\[\/PITFALL\]/g,"").trim(); }

async function loadStorage() {
  try {
    const [r1,r2,r3] = await Promise.all([
      window.storage.get("intern-v1-logs"),
      window.storage.get("intern-v1-pitfalls"),
      window.storage.get("intern-v1-reminders"),
    ]);
    return {
      logs: r1 ? JSON.parse(r1.value) : [],
      pitfalls: r2 ? JSON.parse(r2.value) : [],
      reminders: r3 ? JSON.parse(r3.value) : [
        { id:1, time:"10:00", label:"点午餐", icon:"🍱" },
        { id:2, time:"13:30", label:"点晚餐", icon:"🍱" },
        { id:3, time:"18:20", label:"买动车票", icon:"🚄" },
        { id:4, time:"18:30", label:"打卡下班", icon:"🕕" },
      ],
    };
  } catch { return { logs:[], pitfalls:[], reminders:[] }; }
}
async function saveLogs(v) { try { await window.storage.set("intern-v1-logs",JSON.stringify(v)); } catch {} }
async function savePitfalls(v) { try { await window.storage.set("intern-v1-pitfalls",JSON.stringify(v)); } catch {} }
async function saveReminders(v) { try { await window.storage.set("intern-v1-reminders",JSON.stringify(v)); } catch {} }

// ── Design tokens ──────────────────────────────────────────────────────────────
const C = {
  bg:          "#eef3fd",
  surface:     "#ffffff",
  border:      "#dce8fd",
  accent:      "#4267b2",
  accentLight: "#e8f0fe",
  accentDark:  "#1e3a6e",
  text:        "#1a2a4a",
  textMid:     "#3a5080",
  textMuted:   "#4a5568",
  success:     "#27ae60",
  danger:      "#e74c3c",
  warning:     "#f39c12",
};

export default function App() {
  const [tab, setTab] = useState("home");
  const [logs, setLogs] = useState([]);
  const [pitfalls, setPitfalls] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [reminderChecked, setReminderChecked] = useState({});
  const [ready, setReady] = useState(false);

  const emptyToday = () => ({ key:todayKey(), tasks:[], review:"", reviewAnswers:{done:"",blocker:"",tomorrow:"",report:""} });
  const [todayLog, setTodayLog] = useState(emptyToday());
  const [toast, setToast] = useState("");

  const [newTask, setNewTask] = useState("");
  const [newPriority, setNewPriority] = useState(PRIORITIES[0]);
  const [newDDL, setNewDDL] = useState("");

  const [messages, setMessages] = useState([{ role:"assistant", content:"嘿！我是你的职场助手 👋\n\n我记得你所有的工作记录和踩坑历史，随时可以帮你。\n\n今天有什么想聊的？" }]);
  const [chatInput, setChatInput] = useState("");
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef(null);
  const chatRef = useRef(null);

  const [editingReminders, setEditingReminders] = useState(false);
  const [editReminders, setEditReminders] = useState([]);

  const [generatingReview, setGeneratingReview] = useState(false);

  const [importView, setImportView] = useState(false);
  const [importWeeks, setImportWeeks] = useState([
    { week:"第1周", work:"", problems:"", feedback:"" },
    { week:"第2周", work:"", problems:"", feedback:"" },
    { week:"第3周", work:"", problems:"", feedback:"" },
  ]);
  const [importing, setImporting] = useState(false);
  const [importDone, setImportDone] = useState(false);

  const [showPitfallForm, setShowPitfallForm] = useState(false);
  const [newPitfall, setNewPitfall] = useState({ problem:"", solution:"", habit:"" });

  const [growthAnalysis, setGrowthAnalysis] = useState("");
  const [growthLoading, setGrowthLoading] = useState(false);

  // Export / Import
  const [showDataModal, setShowDataModal] = useState(false);
  const [dataModalMode, setDataModalMode] = useState("export");
  const [exportText, setExportText] = useState("");
  const [importText, setImportText] = useState("");
  const [importDataDone, setImportDataDone] = useState(false);
  const [copyDone, setCopyDone] = useState(false);

  useEffect(() => {
    loadStorage().then(({ logs:l, pitfalls:p, reminders:r }) => {
      setLogs(l); setPitfalls(p); setReminders(r);
      const ex = l.find(x=>x.key===todayKey());
      if (ex) setTodayLog(ex);
      try {
        const stored = localStorage.getItem(`rc-${todayKey()}`);
        if (stored) setReminderChecked(JSON.parse(stored));
      } catch {}
      setReady(true);
    });
  }, []);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior:"smooth" }); }, [messages]);

  function showToast(msg) { setToast(msg); setTimeout(()=>setToast(""),2000); }

  function toggleCheck(id) {
    const next = { ...reminderChecked, [id]:!reminderChecked[id] };
    setReminderChecked(next);
    try { localStorage.setItem(`rc-${todayKey()}`,JSON.stringify(next)); } catch {}
  }

  function persistToday(tl, msg) {
    const newLogs = [...logs.filter(l=>l.key!==tl.key), tl].sort((a,b)=>a.key.localeCompare(b.key));
    setLogs(newLogs); saveLogs(newLogs);
    if (msg) showToast(msg);
  }

  function addTask() {
    if (!newTask.trim()) return;
    const t = { id:Date.now(), text:newTask.trim(), priority:newPriority, status:"todo", date:todayKey(), ddl:newDDL||"" };
    setTodayLog(prev=>({ ...prev, tasks:[...prev.tasks, t] }));
    setNewTask(""); setNewDDL("");
  }
  function setTaskStatus(id, status) {
    setTodayLog(prev=>({ ...prev, tasks:prev.tasks.map(t=>t.id===id?{...t,status}:t) }));
  }
  function removeTask(id) {
    setTodayLog(prev=>({ ...prev, tasks:prev.tasks.filter(t=>t.id!==id) }));
  }
  function postponeTask(task) {
    const tk = tomorrowKey();
    const tl = logs.find(l=>l.key===tk) || { key:tk, tasks:[], review:"", reviewAnswers:{done:"",blocker:"",tomorrow:"",report:""} };
    const updated = { ...tl, tasks:[...tl.tasks, {...task, status:"todo", date:tk}] };
    const newLogs = [...logs.filter(l=>l.key!==tk), updated].sort((a,b)=>a.key.localeCompare(b.key));
    setLogs(newLogs); saveLogs(newLogs);
    removeTask(task.id);
    showToast("已顺延到明天 →");
  }

  async function sendChat(text) {
    const msg = text||chatInput.trim();
    if (!msg||loading) return;
    const newMsgs = [...messages, { role:"user", content:msg }];
    setMessages(newMsgs); setChatInput(""); setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({ model:"claude-sonnet-4-6", max_tokens:1000, system:buildPrompt(logs,pitfalls), messages:newMsgs.map(m=>({role:m.role,content:m.content})) })
      });
      const data = await res.json();
      const raw = data.content?.map(b=>b.text||"").join("")||"出错了，请重试。";
      const pitfall = extractPitfall(raw);
      const clean = cleanReply(raw);
      if (pitfall) { const np=[...pitfalls,pitfall]; setPitfalls(np); savePitfalls(np); }
      setMessages([...newMsgs, { role:"assistant", content:clean+(pitfall?"\n\n📓 已自动记录到踩坑本":"") }]);
    } catch {
      setMessages([...newMsgs, { role:"assistant", content:"网络出错，请重试 😅" }]);
    } finally { setLoading(false); chatRef.current?.focus(); }
  }

  async function generateReview() {
    if (messages.length<=1) return;
    setGeneratingReview(true);
    const history = messages.map(m=>`${m.role==="user"?"我":"助手"}：${m.content}`).join("\n");
    try {
      const res = await fetch("/api/chat", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          model:"claude-sonnet-4-6", max_tokens:600,
          system:`根据对话内容生成结构化复盘，只输出JSON：{"done":"...","blocker":"...","tomorrow":"...","report":"..."}。done=完成了什么，blocker=卡点，tomorrow=明天最重要一件事，report=需要汇报领导的事。简洁口语化。`,
          messages:[{ role:"user", content:`今天对话：\n${history}\n\n生成复盘。` }]
        })
      });
      const data = await res.json();
      const raw = data.content?.map(b=>b.text||"").join("")||"{}";
      let parsed = {};
      try { parsed = JSON.parse(raw.replace(/```json|```/g,"").trim()); } catch {}
      setTodayLog(prev=>({ ...prev, reviewAnswers:{ done:parsed.done||"", blocker:parsed.blocker||"", tomorrow:parsed.tomorrow||"", report:parsed.report||"" } }));
      showToast("复盘已生成，可以编辑后保存");
    } catch {}
    finally { setGeneratingReview(false); }
  }

  async function runImport() {
    setImporting(true);
    const content = importWeeks.map(w=>`${w.week}：${w.work||"（未填）"}，问题：${w.problems||"（未填）"}，反馈：${w.feedback||"（未填）"}`).join("\n");
    try {
      const res = await fetch("/api/chat", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          model:"claude-sonnet-4-6", max_tokens:1000,
          system:`从描述中提取踩坑记录，输出JSON数组：[{"problem":"...","solution":"...","habit":"..."}]。只输出JSON。`,
          messages:[{ role:"user", content }]
        })
      });
      const data = await res.json();
      const raw = data.content?.map(b=>b.text||"").join("")||"[]";
      let parsed = [];
      try { parsed = JSON.parse(raw.replace(/```json|```/g,"").trim()); } catch {}
      const np = [...pitfalls, ...parsed.map(p=>({...p,date:"历史导入"}))];
      setPitfalls(np); savePitfalls(np);
      const now = new Date();
      const weekLogs = importWeeks.map((w,i)=>{
        const d=new Date(now); d.setDate(d.getDate()-(importWeeks.length-i)*7);
        const k=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
        return { key:k, tasks:[], review:`${w.week}：${w.work} | 问题：${w.problems} | 反馈：${w.feedback}`, reviewAnswers:{done:"",blocker:"",tomorrow:"",report:""} };
      });
      const nl=[...logs,...weekLogs].sort((a,b)=>a.key.localeCompare(b.key));
      setLogs(nl); saveLogs(nl);
      setImportDone(true);
    } catch { alert("导入失败，请重试"); }
    finally { setImporting(false); }
  }

  async function analyzeGrowth() {
    setGrowthLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({
          model:"claude-sonnet-4-6", max_tokens:800,
          system:buildPrompt(logs,pitfalls),
          messages:[{ role:"user", content:"根据我所有记录，给我成长分析：完成情况、成长点、需改进的地方、重复问题、一句话总评。简洁有力。" }]
        })
      });
      const data = await res.json();
      setGrowthAnalysis(data.content?.map(b=>b.text||"").join("")||"");
    } catch { setGrowthAnalysis("分析失败，请重试"); }
    finally { setGrowthLoading(false); }
  }

  // ── Export ──
  function openExport() {
    const data = { logs, pitfalls, reminders };
    setExportText(JSON.stringify(data, null, 2));
    setDataModalMode("export");
    setCopyDone(false);
    setShowDataModal(true);
  }

  function doCopy() {
    try { navigator.clipboard.writeText(exportText); } catch {}
    setCopyDone(true);
    setTimeout(() => setCopyDone(false), 2500);
  }

  // ── Import data ──
  function doImportData() {
    try {
      const parsed = JSON.parse(importText.trim());
      if (parsed.logs) { setLogs(parsed.logs); saveLogs(parsed.logs); }
      if (parsed.pitfalls) { setPitfalls(parsed.pitfalls); savePitfalls(parsed.pitfalls); }
      if (parsed.reminders) { setReminders(parsed.reminders); saveReminders(parsed.reminders); }
      const ex = (parsed.logs||[]).find(x=>x.key===todayKey());
      if (ex) setTodayLog(ex);
      setImportDataDone(true);
    } catch { alert("格式不对，请检查是否是完整的导出数据"); }
  }

  const yesterdayUnfinished = (() => {
    const y = logs.find(l=>l.key===yesterdayKey());
    return y ? y.tasks.filter(t=>t.status!=="done") : [];
  })();

  const nowM = nowMins();

  // ── Shared styles ──
  const card = { background:C.surface, borderRadius:16, padding:16, marginBottom:12, boxShadow:"0 2px 12px rgba(66,103,178,.10), 0 1px 4px rgba(66,103,178,.06)" };
  const cardLabel = { fontSize:11, color:C.accentDark, fontWeight:700, textTransform:"uppercase", letterSpacing:.6, marginBottom:10 };
  const inp = { background:C.bg, border:`1px solid ${C.border}`, borderRadius:9, padding:"8px 12px", color:C.text, fontSize:13, outline:"none", fontFamily:"inherit", width:"100%", boxSizing:"border-box" };
  const btnPrimary = { padding:"9px 18px", borderRadius:10, border:"none", background:`linear-gradient(135deg,${C.accent},#6b8fd4)`, color:"#fff", fontSize:13, fontWeight:600, cursor:"pointer", boxShadow:`0 4px 14px rgba(66,103,178,.25)` };
  const btnGhost = { padding:"7px 14px", borderRadius:8, border:`1px solid ${C.border}`, background:"none", color:C.textMuted, fontSize:12, cursor:"pointer", fontWeight:500 };

  if (!ready) return <div style={{ display:"flex",alignItems:"center",justifyContent:"center",height:"100vh",background:C.bg,color:C.textMuted,fontSize:14 }}>加载中...</div>;

  return (
    <div style={{ display:"flex", flexDirection:"column", height:"100vh", background:C.bg, color:C.text, fontFamily:"'Inter','PingFang SC',system-ui,sans-serif", fontSize:14 }}>

      {/* ── Reminder bar ── */}
      <div style={{ background:C.surface, borderBottom:`1px solid ${C.border}`, padding:"8px 12px", boxShadow:"0 1px 4px rgba(66,103,178,.07)" }}>
        <div style={{ display:"flex", gap:6, alignItems:"center", overflowX:"auto" }}>
          {[...reminders].sort((a,b)=>timeToMins(a.time)-timeToMins(b.time)).map(r=>{
            const passed = nowM > timeToMins(r.time);
            const checked = reminderChecked[r.id];
            const done = passed||checked;
            return (
              <button key={r.id} onClick={()=>toggleCheck(r.id)} style={{ display:"flex",alignItems:"center",gap:5,padding:"5px 11px",borderRadius:20,background:done?C.bg:C.accentLight,border:`1px solid ${done?C.border:C.accent}`,whiteSpace:"nowrap",opacity:done?.45:1,textDecoration:done?"line-through":"none",cursor:"pointer",transition:"all .2s",flexShrink:0 }}>
                <span style={{ fontSize:14 }}>{checked?"✅":r.icon}</span>
                <span style={{ fontSize:11, color:done?C.textMuted:C.accent, fontWeight:600 }}>{r.time} {r.label}</span>
              </button>
            );
          })}
          <button onClick={()=>{ setEditReminders(JSON.parse(JSON.stringify(reminders))); setEditingReminders(true); }} style={{ ...btnGhost, padding:"5px 10px", fontSize:11, flexShrink:0, marginLeft:"auto" }}>✏️ 编辑</button>
        </div>
      </div>

      {/* ── Reminder edit modal ── */}
      {editingReminders&&(
        <div style={{ position:"fixed",inset:0,background:"rgba(26,42,74,.35)",zIndex:200,display:"flex",alignItems:"flex-end" }}>
          <div style={{ background:C.surface,borderRadius:"20px 20px 0 0",width:"100%",maxHeight:"80vh",overflowY:"auto",padding:20,boxShadow:"0 -8px 32px rgba(66,103,178,.15)" }}>
            <div style={{ fontWeight:700,fontSize:15,color:C.text,marginBottom:16 }}>✏️ 编辑每日提醒</div>
            {editReminders.map((r,i)=>(
              <div key={r.id} style={{ display:"flex",gap:8,alignItems:"center",marginBottom:10 }}>
                <input value={r.icon} onChange={e=>setEditReminders(prev=>prev.map((x,j)=>j===i?{...x,icon:e.target.value}:x))} style={{ ...inp,width:44,textAlign:"center",padding:"8px 4px" }} maxLength={2}/>
                <input type="time" value={r.time} onChange={e=>setEditReminders(prev=>prev.map((x,j)=>j===i?{...x,time:e.target.value}:x))} style={{ ...inp,width:92 }}/>
                <input value={r.label} onChange={e=>setEditReminders(prev=>prev.map((x,j)=>j===i?{...x,label:e.target.value}:x))} style={{ ...inp,flex:1 }} placeholder="提醒内容"/>
                <button onClick={()=>setEditReminders(prev=>prev.filter((_,j)=>j!==i))} style={{ background:"none",border:"none",color:C.danger,fontSize:20,cursor:"pointer",flexShrink:0 }}>×</button>
              </div>
            ))}
            <button onClick={()=>setEditReminders(prev=>[...prev,{id:Date.now(),time:"09:00",label:"新提醒",icon:"⏰"}])} style={{ ...btnGhost,width:"100%",marginBottom:14,padding:10,textAlign:"center" }}>+ 添加提醒</button>
            <div style={{ display:"flex",gap:8 }}>
              <button onClick={()=>setEditingReminders(false)} style={{ ...btnGhost,flex:1,padding:11 }}>取消</button>
              <button onClick={()=>{ setReminders(editReminders); saveReminders(editReminders); setEditingReminders(false); showToast("提醒已保存"); }} style={{ ...btnPrimary,flex:2 }}>保存</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Toast ── */}
      {toast&&<div style={{ position:"fixed",top:72,left:"50%",transform:"translateX(-50%)",background:C.accentDark,color:"#fff",padding:"8px 20px",borderRadius:20,fontSize:13,fontWeight:600,zIndex:300,boxShadow:"0 4px 20px rgba(30,58,110,.3)",whiteSpace:"nowrap" }}>✅ {toast}</div>}

      {/* ── Content ── */}
      <div style={{ flex:1,overflowY:"auto" }}>

        {/* HOME */}
        {tab==="home"&&(
          <div style={{ padding:16 }}>
            <div style={{ fontSize:13,color:C.textMid,fontWeight:600,marginBottom:14 }}>{todayDisplay()}</div>

            {yesterdayUnfinished.length>0&&(
              <div style={{ ...card, borderLeft:`4px solid ${C.danger}`, background:"#fff8f8" }}>
                <div style={{ ...cardLabel, color:C.danger }}>⚠️ 昨日未完成 ({yesterdayUnfinished.length})</div>
                {yesterdayUnfinished.map(t=>(
                  <div key={t.id} style={{ display:"flex",alignItems:"center",gap:8,marginBottom:7 }}>
                    <span style={{ flex:1,fontSize:13,color:C.text }}>{t.priority} {t.text}{t.ddl&&<span style={{ color:C.warning,fontSize:11,marginLeft:6 }}>DDL {t.ddl}</span>}</span>
                    <button onClick={()=>setTodayLog(prev=>({...prev,tasks:[...prev.tasks,{...t,status:"todo",date:todayKey()}]}))} style={{ ...btnGhost,fontSize:11,color:C.accent,borderColor:C.accent,padding:"4px 10px" }}>加入今天</button>
                  </div>
                ))}
              </div>
            )}

            <div style={card}>
              <div style={cardLabel}>📋 今日任务</div>
              {todayLog.tasks.length===0
                ? <div style={{ color:C.textMuted,fontSize:13,textAlign:"center",padding:"14px 0" }}>还没有任务 · 去任务标签添加</div>
                : todayLog.tasks.map(t=>(
                  <div key={t.id} style={{ display:"flex",alignItems:"center",gap:8,padding:"8px 0",borderBottom:`1px solid ${C.border}` }}>
                    <div style={{ width:8,height:8,borderRadius:"50%",flexShrink:0,background:t.priority.includes("🔴")?"#e74c3c":t.priority.includes("🟡")?"#f39c12":t.priority.includes("🟠")?"#e67e22":"#95a5a6" }}/>
                    <span style={{ flex:1,fontSize:13,color:C.text,textDecoration:t.status==="done"?"line-through":"none",opacity:t.status==="done"?.45:1 }}>
                      {t.text}{t.ddl&&<span style={{ color:C.warning,fontSize:11,marginLeft:6 }}>📅 {t.ddl}</span>}
                    </span>
                    <span style={{ fontSize:10,padding:"2px 9px",borderRadius:10,fontWeight:600,background:t.status==="done"?"#e8faf0":t.status==="doing"?"#fef3cd":"#fce8e8",color:t.status==="done"?C.success:t.status==="doing"?C.warning:C.danger }}>
                      {t.status==="done"?"完成":t.status==="doing"?"进行中":"待开始"}
                    </span>
                  </div>
                ))
              }
            </div>

            <div style={card}>
              <div style={{ display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12 }}>
                <div style={cardLabel}>🌙 今日复盘</div>
                <button onClick={generateReview} disabled={generatingReview||messages.length<=1} style={{ ...btnPrimary,padding:"6px 13px",fontSize:11,opacity:(generatingReview||messages.length<=1)?.5:1 }}>
                  {generatingReview?"生成中...":"✨ 根据今日对话生成"}
                </button>
              </div>
              {messages.length<=1&&<div style={{ fontSize:11,color:C.textMuted,marginBottom:10,padding:"8px 12px",background:C.accentLight,borderRadius:8 }}>💡 先去💬对话标签跟AI聊聊今天的工作，再回来生成复盘</div>}
              {[{key:"done",label:"今天完成了什么？"},{key:"blocker",label:"遇到了什么卡点？"},{key:"tomorrow",label:"明天最重要的一件事"},{key:"report",label:"需要同步给领导吗？"}].map(({key,label})=>(
                <div key={key} style={{ marginBottom:10 }}>
                  <div style={{ fontSize:12,color:C.accentDark,fontWeight:600,marginBottom:4 }}>{label}</div>
                  <textarea value={todayLog.reviewAnswers?.[key]||""} onChange={e=>setTodayLog(prev=>({...prev,reviewAnswers:{...prev.reviewAnswers,[key]:e.target.value}}))} style={{ ...inp,minHeight:54,resize:"vertical" }} onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}/>
                </div>
              ))}
              <button onClick={()=>{
                const review=Object.entries(todayLog.reviewAnswers||{}).map(([k,v])=>{ const lb={done:"完成",blocker:"卡点",tomorrow:"明天",report:"汇报"}; return v?`${lb[k]}：${v}`:""; }).filter(Boolean).join("\n");
                persistToday({...todayLog,review},"复盘已保存 ✓");
              }} style={{ ...btnPrimary,width:"100%",padding:11 }}>💾 保存复盘</button>
            </div>

            {logs.length<4&&(
              <button onClick={()=>setImportView(true)} style={{ ...btnGhost,width:"100%",padding:12,textAlign:"center",fontSize:13 }}>📥 导入过去3周的工作记录</button>
            )}
          </div>
        )}

        {/* TASKS */}
        {tab==="tasks"&&(
          <div style={{ padding:16 }}>
            <div style={{ fontSize:13,color:C.textMid,fontWeight:600,marginBottom:14 }}>{todayDisplay()}</div>
            <div style={card}>
              <div style={cardLabel}>+ 添加任务</div>
              <input value={newTask} onChange={e=>setNewTask(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addTask()} placeholder="任务内容..." style={{ ...inp,marginBottom:8 }} onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}/>
              <select value={newPriority} onChange={e=>setNewPriority(e.target.value)} style={{ ...inp,marginBottom:8 }}>
                {PRIORITIES.map(p=><option key={p}>{p}</option>)}
              </select>
              <div style={{ display:"flex",alignItems:"center",gap:10,marginBottom:12 }}>
                <span style={{ fontSize:12,color:C.accentDark,fontWeight:600,whiteSpace:"nowrap" }}>截止日期</span>
                <input type="date" value={newDDL} onChange={e=>setNewDDL(e.target.value)} style={{ ...inp }}/>
              </div>
              <button onClick={addTask} style={{ ...btnPrimary,width:"100%" }}>+ 添加</button>
            </div>

            {["todo","doing","done"].map(status=>{
              const tasks=todayLog.tasks.filter(t=>t.status===status);
              if (!tasks.length) return null;
              const label=status==="todo"?"待开始":status==="doing"?"进行中":"已完成";
              return (
                <div key={status} style={{ marginBottom:14 }}>
                  <div style={{ fontSize:11,color:C.accentDark,fontWeight:700,textTransform:"uppercase",letterSpacing:.6,marginBottom:8 }}>{label} ({tasks.length})</div>
                  {tasks.map(t=>(
                    <div key={t.id} style={{ ...card,marginBottom:8,padding:"12px 14px" }}>
                      <div style={{ display:"flex",alignItems:"flex-start",gap:8 }}>
                        <div style={{ flex:1 }}>
                          <div style={{ fontSize:13,color:C.text,textDecoration:status==="done"?"line-through":"none",opacity:status==="done"?.5:1,marginBottom:t.ddl?4:0 }}>{t.priority} {t.text}</div>
                          {t.ddl&&<div style={{ fontSize:11,color:C.warning,fontWeight:500 }}>📅 截止：{t.ddl}</div>}
                        </div>
                        <div style={{ display:"flex",gap:6,alignItems:"center",flexShrink:0 }}>
                          <select value={t.status} onChange={e=>setTaskStatus(t.id,e.target.value)} style={{ background:C.bg,border:`1px solid ${C.border}`,borderRadius:7,color:C.textMuted,fontSize:11,padding:"4px 7px",outline:"none" }}>
                            <option value="todo">待开始</option>
                            <option value="doing">进行中</option>
                            <option value="done">已完成</option>
                          </select>
                          {status!=="done"&&<button onClick={()=>postponeTask(t)} style={{ ...btnGhost,fontSize:11,padding:"4px 9px" }}>→明天</button>}
                          <button onClick={()=>removeTask(t.id)} style={{ background:"none",border:"none",color:C.textMuted,cursor:"pointer",fontSize:20,lineHeight:1 }}>×</button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
            <button onClick={()=>persistToday(todayLog,"任务已保存 ✓")} style={{ ...btnPrimary,width:"100%",padding:12 }}>💾 保存</button>
          </div>
        )}

        {/* CHAT */}
        {tab==="chat"&&(
          <div style={{ display:"flex",flexDirection:"column",height:"calc(100vh - 140px)" }}>
            <div style={{ flex:1,overflowY:"auto",padding:"14px 16px",display:"flex",flexDirection:"column",gap:12 }}>
              {messages.map((m,i)=>(
                <div key={i} style={{ display:"flex",justifyContent:m.role==="user"?"flex-end":"flex-start" }}>
                  {m.role==="assistant"&&<div style={{ width:30,height:30,borderRadius:9,background:`linear-gradient(135deg,${C.accent},#6b8fd4)`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:15,marginRight:8,marginTop:2,flexShrink:0,boxShadow:"0 2px 8px rgba(66,103,178,.25)" }}>🧠</div>}
                  <div style={{ maxWidth:"78%",padding:"10px 14px",borderRadius:m.role==="user"?"16px 16px 4px 16px":"16px 16px 16px 4px",background:m.role==="user"?`linear-gradient(135deg,${C.accent},#6b8fd4)`:C.surface,fontSize:13,lineHeight:1.75,color:m.role==="user"?"#fff":C.text,border:m.role==="assistant"?`1px solid ${C.border}`:"none",whiteSpace:"pre-wrap",boxShadow:m.role==="assistant"?"0 2px 10px rgba(66,103,178,.08)":"0 2px 10px rgba(66,103,178,.2)" }}>
                    {m.content}
                  </div>
                </div>
              ))}
              {loading&&(
                <div style={{ display:"flex",alignItems:"center",gap:8 }}>
                  <div style={{ width:30,height:30,borderRadius:9,background:`linear-gradient(135deg,${C.accent},#6b8fd4)`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:15,boxShadow:"0 2px 8px rgba(66,103,178,.25)" }}>🧠</div>
                  <div style={{ padding:"10px 16px",borderRadius:"16px 16px 16px 4px",background:C.surface,border:`1px solid ${C.border}`,display:"flex",gap:5,alignItems:"center",boxShadow:"0 2px 10px rgba(66,103,178,.08)" }}>
                    {[0,1,2].map(j=><div key={j} style={{ width:7,height:7,borderRadius:"50%",background:C.accent,animation:"pulse 1.2s ease-in-out infinite",animationDelay:`${j*.2}s` }}/>)}
                  </div>
                </div>
              )}
              {messages.length<=1&&(
                <div style={{ display:"flex",flexWrap:"wrap",gap:8,marginTop:4 }}>
                  {[
                    { label:"🌙 收工复盘", p:"帮我做今天的收工复盘，一步步引导我" },
                    { label:"🔍 任务预演", p:"我有一个任务想预演一下可能遇到的问题" },
                    { label:"😵 遇到问题了", p:"我工作中遇到了一个问题想跟你聊聊" },
                    { label:"✅ 汇报进展", p:"我需要向领导汇报工作进展，帮我组织语言" },
                  ].map(a=>(
                    <button key={a.label} onClick={()=>sendChat(a.p)} style={{ padding:"8px 14px",borderRadius:20,border:`1px solid ${C.border}`,background:C.surface,color:C.textMuted,fontSize:12,cursor:"pointer",fontWeight:500,boxShadow:"0 1px 6px rgba(66,103,178,.08)" }}>{a.label}</button>
                  ))}
                </div>
              )}
              <div ref={bottomRef}/>
            </div>
            <div style={{ padding:"10px 14px 16px",borderTop:`1px solid ${C.border}`,background:C.surface,display:"flex",gap:8,alignItems:"flex-end",boxShadow:"0 -2px 10px rgba(66,103,178,.07)" }}>
              <textarea ref={chatRef} value={chatInput} onChange={e=>setChatInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendChat();}}} placeholder="说说今天发生了什么..." rows={1} style={{ flex:1,background:C.bg,border:`1px solid ${C.border}`,borderRadius:10,padding:"9px 12px",color:C.text,fontSize:13,resize:"none",outline:"none",lineHeight:1.5,fontFamily:"inherit",maxHeight:100,overflowY:"auto" }} onInput={e=>{e.target.style.height="auto";e.target.style.height=Math.min(e.target.scrollHeight,100)+"px";}} onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}/>
              <button onClick={()=>sendChat()} disabled={!chatInput.trim()||loading} style={{ width:40,height:40,borderRadius:10,border:"none",flexShrink:0,background:chatInput.trim()&&!loading?`linear-gradient(135deg,${C.accent},#6b8fd4)`:"#dce8fd",color:chatInput.trim()&&!loading?"#fff":C.textMuted,cursor:chatInput.trim()&&!loading?"pointer":"default",fontSize:18,display:"flex",alignItems:"center",justifyContent:"center",boxShadow:chatInput.trim()&&!loading?"0 4px 14px rgba(66,103,178,.3)":"none" }}>↑</button>
            </div>
          </div>
        )}

        {/* PITFALLS */}
        {tab==="pitfalls"&&(
          <div style={{ padding:16 }}>
            <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14 }}>
              <div>
                <div style={{ fontWeight:700,fontSize:16,color:C.text }}>📓 踩坑本</div>
                <div style={{ fontSize:11,color:C.textMuted,marginTop:2 }}>共 {pitfalls.length} 条 · AI对话自动记录</div>
              </div>
              <button onClick={()=>setShowPitfallForm(true)} style={btnPrimary}>+ 手动添加</button>
            </div>
            {showPitfallForm&&(
              <div style={{ ...card,borderLeft:`4px solid ${C.accent}` }}>
                <div style={{ fontSize:12,color:C.accentDark,fontWeight:700,marginBottom:12 }}>新增踩坑记录</div>
                {[{key:"problem",label:"❗ 遇到了什么问题？"},{key:"solution",label:"✅ 解决方案是什么？"},{key:"habit",label:"💡 以后养成什么习惯？"}].map(({key,label})=>(
                  <div key={key} style={{ marginBottom:10 }}>
                    <div style={{ fontSize:12,color:C.accentDark,fontWeight:600,marginBottom:4 }}>{label}</div>
                    <textarea value={newPitfall[key]} onChange={e=>setNewPitfall(prev=>({...prev,[key]:e.target.value}))} style={{ ...inp,minHeight:52,resize:"vertical" }} onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}/>
                  </div>
                ))}
                <div style={{ display:"flex",gap:8 }}>
                  <button onClick={()=>setShowPitfallForm(false)} style={{ ...btnGhost,flex:1,padding:10 }}>取消</button>
                  <button onClick={()=>{ if(!newPitfall.problem.trim()) return; const np=[...pitfalls,{...newPitfall,date:todayKey()}]; setPitfalls(np); savePitfalls(np); setNewPitfall({problem:"",solution:"",habit:""}); setShowPitfallForm(false); showToast("已添加到踩坑本"); }} style={{ ...btnPrimary,flex:2 }}>保存</button>
                </div>
              </div>
            )}
            {pitfalls.length===0&&<div style={{ textAlign:"center",color:C.textMuted,padding:48,fontSize:13,lineHeight:2 }}>还没有踩坑记录<br/>跟AI对话时发现问题会自动添加</div>}
            {[...pitfalls].reverse().map((p,i)=>(
              <div key={i} style={card}>
                <div style={{ fontSize:11,color:C.textMuted,marginBottom:10,fontWeight:500 }}>{p.date}</div>
                <div style={{ padding:"9px 12px",borderRadius:9,marginBottom:8,background:"#fff5f5",borderLeft:`3px solid ${C.danger}` }}>
                  <div style={{ fontSize:10,color:C.danger,fontWeight:700,marginBottom:3 }}>❗ 问题</div>
                  <div style={{ fontSize:13,color:C.text,lineHeight:1.6 }}>{p.problem}</div>
                </div>
                <div style={{ padding:"9px 12px",borderRadius:9,marginBottom:8,background:"#f0fff4",borderLeft:`3px solid ${C.success}` }}>
                  <div style={{ fontSize:10,color:C.success,fontWeight:700,marginBottom:3 }}>✅ 解决方案</div>
                  <div style={{ fontSize:13,color:C.text,lineHeight:1.6 }}>{p.solution}</div>
                </div>
                <div style={{ padding:"9px 12px",borderRadius:9,background:C.accentLight,borderLeft:`3px solid ${C.accent}` }}>
                  <div style={{ fontSize:10,color:C.accent,fontWeight:700,marginBottom:3 }}>💡 习惯建议</div>
                  <div style={{ fontSize:13,color:C.text,lineHeight:1.6 }}>{p.habit}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* GROWTH */}
        {tab==="growth"&&(
          <div style={{ padding:16 }}>
            <div style={{ fontWeight:700,fontSize:16,color:C.text,marginBottom:2 }}>📈 成长记录</div>
            <div style={{ fontSize:11,color:C.textMuted,marginBottom:16 }}>实习记录 {logs.length} 天</div>
            <div style={{ display:"flex",gap:10,marginBottom:16 }}>
              {[
                { label:"记录天数", val:logs.length, color:C.accent },
                { label:"完成任务", val:logs.reduce((s,l)=>s+l.tasks.filter(t=>t.status==="done").length,0), color:C.success },
                { label:"踩坑记录", val:pitfalls.length, color:C.warning },
              ].map(item=>(
                <div key={item.label} style={{ flex:1,...card,textAlign:"center",marginBottom:0,padding:"14px 8px" }}>
                  <div style={{ fontSize:26,fontWeight:700,color:item.color }}>{item.val}</div>
                  <div style={{ fontSize:11,color:C.textMuted,marginTop:3,fontWeight:500 }}>{item.label}</div>
                </div>
              ))}
            </div>
            <button onClick={analyzeGrowth} disabled={growthLoading} style={{ ...btnPrimary,width:"100%",padding:12,marginBottom:10,opacity:growthLoading?.6:1 }}>
              {growthLoading?"AI分析中...":"🤖 AI分析我的成长"}
            </button>
            <div style={{ display:"flex",gap:8,marginBottom:16 }}>
              <button onClick={openExport} style={{ ...btnGhost,flex:1,padding:10,textAlign:"center",fontSize:12 }}>📤 导出数据</button>
              <button onClick={()=>{ setDataModalMode("import"); setImportText(""); setImportDataDone(false); setShowDataModal(true); }} style={{ ...btnGhost,flex:1,padding:10,textAlign:"center",fontSize:12 }}>📥 导入数据</button>
            </div>
            {growthAnalysis&&<div style={{ ...card,whiteSpace:"pre-wrap",fontSize:13,lineHeight:1.85,color:C.text }}>{growthAnalysis}</div>}
            {pitfalls.length>0&&(
              <>
                <div style={{ fontSize:11,color:C.accentDark,fontWeight:700,textTransform:"uppercase",letterSpacing:.6,marginBottom:10,marginTop:4 }}>最近踩坑</div>
                {pitfalls.slice(-3).reverse().map((p,i)=>(
                  <div key={i} style={{ ...card,marginBottom:8,padding:"12px 14px" }}>
                    <div style={{ fontSize:12,color:C.danger,marginBottom:4,fontWeight:500 }}>❗ {p.problem}</div>
                    <div style={{ fontSize:11,color:C.accent,fontWeight:500 }}>💡 {p.habit}</div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>

      {/* Import modal */}
      {importView&&(
        <div style={{ position:"fixed",inset:0,background:"rgba(26,42,74,.35)",zIndex:200,display:"flex",alignItems:"flex-end" }}>
          <div style={{ background:C.surface,borderRadius:"20px 20px 0 0",width:"100%",maxHeight:"85vh",overflowY:"auto",padding:20,boxShadow:"0 -8px 32px rgba(66,103,178,.15)" }}>
            <div style={{ fontWeight:700,fontSize:15,color:C.text,marginBottom:4 }}>📥 导入历史工作记录</div>
            <div style={{ fontSize:12,color:C.textMuted,marginBottom:18 }}>AI会自动整理进踩坑本和历史</div>
            {importDone?(
              <div style={{ textAlign:"center",padding:28 }}>
                <div style={{ fontSize:40,marginBottom:10 }}>✅</div>
                <div style={{ fontWeight:700,fontSize:15,marginBottom:6,color:C.text }}>导入完成！</div>
                <div style={{ color:C.textMuted,fontSize:12,marginBottom:20 }}>历史记录和踩坑已整理好了</div>
                <button onClick={()=>{ setImportView(false); setImportDone(false); }} style={btnPrimary}>关闭</button>
              </div>
            ):(
              <>
                {importWeeks.map((w,i)=>(
                  <div key={i} style={{ marginBottom:18 }}>
                    <div style={{ fontSize:12,color:C.accent,fontWeight:700,marginBottom:9 }}>{w.week}</div>
                    <textarea placeholder="做了什么工作？" value={w.work} onChange={e=>setImportWeeks(prev=>prev.map((x,j)=>j===i?{...x,work:e.target.value}:x))} style={{ ...inp,minHeight:54,resize:"vertical",marginBottom:7 }}/>
                    <textarea placeholder="遇到了什么问题或挑战？" value={w.problems} onChange={e=>setImportWeeks(prev=>prev.map((x,j)=>j===i?{...x,problems:e.target.value}:x))} style={{ ...inp,minHeight:46,resize:"vertical",marginBottom:7 }}/>
                    <textarea placeholder="领导给过什么反馈？（没有可不填）" value={w.feedback} onChange={e=>setImportWeeks(prev=>prev.map((x,j)=>j===i?{...x,feedback:e.target.value}:x))} style={{ ...inp,minHeight:40,resize:"vertical" }}/>
                  </div>
                ))}
                <div style={{ display:"flex",gap:8,marginTop:8 }}>
                  <button onClick={()=>setImportView(false)} style={{ ...btnGhost,flex:1,padding:11 }}>取消</button>
                  <button onClick={runImport} disabled={importing} style={{ ...btnPrimary,flex:2,opacity:importing?.6:1 }}>{importing?"AI整理中...":"导入并整理"}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Data export/import modal ── */}
      {showDataModal&&(
        <div style={{ position:"fixed",inset:0,background:"rgba(26,42,74,.35)",zIndex:200,display:"flex",alignItems:"flex-end" }}>
          <div style={{ background:C.surface,borderRadius:"20px 20px 0 0",width:"100%",maxHeight:"85vh",overflowY:"auto",padding:20,boxShadow:"0 -8px 32px rgba(66,103,178,.15)" }}>
            {dataModalMode==="export" ? (
              <>
                <div style={{ fontWeight:700,fontSize:15,color:C.text,marginBottom:4 }}>📤 导出数据</div>
                <div style={{ fontSize:12,color:C.textMuted,marginBottom:14 }}>复制下方数据，保存到备忘录或微信收藏</div>
                <textarea readOnly value={exportText} style={{ ...inp,minHeight:200,resize:"none",fontFamily:"monospace",fontSize:11,marginBottom:12,lineHeight:1.6 }}/>
                <div style={{ display:"flex",gap:8 }}>
                  <button onClick={()=>setShowDataModal(false)} style={{ ...btnGhost,flex:1,padding:11 }}>关闭</button>
                  <button onClick={doCopy} style={{ ...btnPrimary,flex:2,padding:11 }}>{copyDone?"✅ 已复制！":"复制到剪贴板"}</button>
                </div>
              </>
            ) : importDataDone ? (
              <div style={{ textAlign:"center",padding:28 }}>
                <div style={{ fontSize:40,marginBottom:10 }}>✅</div>
                <div style={{ fontWeight:700,fontSize:15,marginBottom:6,color:C.text }}>导入成功！</div>
                <div style={{ color:C.textMuted,fontSize:12,marginBottom:20 }}>所有数据已恢复</div>
                <button onClick={()=>{ setShowDataModal(false); setImportDataDone(false); }} style={btnPrimary}>关闭</button>
              </div>
            ) : (
              <>
                <div style={{ fontWeight:700,fontSize:15,color:C.text,marginBottom:4 }}>📥 导入数据</div>
                <div style={{ fontSize:12,color:C.textMuted,marginBottom:14 }}>把之前导出的数据粘贴到下方</div>
                <textarea value={importText} onChange={e=>setImportText(e.target.value)} placeholder='粘贴导出的JSON数据...' style={{ ...inp,minHeight:200,resize:"none",fontFamily:"monospace",fontSize:11,marginBottom:12,lineHeight:1.6 }} onFocus={e=>e.target.style.borderColor=C.accent} onBlur={e=>e.target.style.borderColor=C.border}/>
                <div style={{ padding:"10px 14px",background:C.accentLight,borderRadius:9,marginBottom:14,fontSize:12,color:C.accentDark }}>
                  ⚠️ 导入会覆盖现有数据，请确认
                </div>
                <div style={{ display:"flex",gap:8 }}>
                  <button onClick={()=>setShowDataModal(false)} style={{ ...btnGhost,flex:1,padding:11 }}>取消</button>
                  <button onClick={doImportData} disabled={!importText.trim()} style={{ ...btnPrimary,flex:2,padding:11,opacity:!importText.trim()?.5:1 }}>导入并覆盖</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Bottom tabs ── */}}
      <div style={{ borderTop:`1px solid ${C.border}`,background:C.surface,display:"flex",boxShadow:"0 -2px 12px rgba(66,103,178,.08)" }}>
        {[
          { key:"home",  icon:"🏠", label:"今日" },
          { key:"tasks", icon:"📋", label:"任务" },
          { key:"chat",  icon:"💬", label:"对话" },
          { key:"pitfalls", icon:"📓", label:"踩坑本" },
          { key:"growth",   icon:"📈", label:"成长" },
        ].map(t=>(
          <button key={t.key} onClick={()=>setTab(t.key)} style={{ flex:1,padding:"10px 4px 12px",border:"none",background:"none",color:tab===t.key?C.accent:C.textMuted,fontSize:10,fontWeight:tab===t.key?700:600,cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:3,borderTop:`2px solid ${tab===t.key?C.accent:"transparent"}`,transition:"all .15s" }}>
            <span style={{ fontSize:18 }}>{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      <style>{`
        @keyframes pulse{0%,80%,100%{opacity:.3;transform:scale(.8)}40%{opacity:1;transform:scale(1)}}
        *{box-sizing:border-box}
        ::-webkit-scrollbar{width:4px}
        ::-webkit-scrollbar-track{background:transparent}
        ::-webkit-scrollbar-thumb{background:#c0d0ee;border-radius:4px}
        textarea,input,select{color-scheme:light}
      `}</style>
    </div>
  );
}
