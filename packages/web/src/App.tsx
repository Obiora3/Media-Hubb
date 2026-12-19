// @ts-nocheck
import React, { useState, useEffect, useCallback, useMemo, useRef, Fragment } from "react"
import { useAuth } from "@/hooks/useAuth"
import { useSupabaseTable } from "@/hooks/useSupabaseTable"
import { AuthScreen } from "@/components/auth/AuthScreen"
import { SetPasswordScreen } from "@/components/auth/SetPasswordScreen"
import { supabase } from "@/lib/supabase"
import { Modal, FF, RoleGuard, SBadge } from "@/components/ui"
import { CRMPage } from "@/components/crm/CRMPage"
import { CrmDashboardCard, PipelineOutlook, CrmFollowUps, dueFollowUps } from "@/components/crm/Widgets"
import { toActivity } from "@/components/crm/types"

/* ═══ HELPERS ═══ */
// App-wide decimal places for money display, kept in sync with settings.decimalPlaces
// (module-level so every local `fa`/`displayMoney` formatter can read it without prop-drilling).
let APP_DECIMALS = 2;
const todayStr = new Date().toISOString().slice(0,10);
const fmt  = (n, sym="₦") => sym + Number(n).toLocaleString("en-NG");
const fmtK = (n, sym="₦") => n>=1e6?sym+(n/1e6).toFixed(1)+"M":n>=1e3?sym+(n/1e3).toFixed(0)+"K":fmt(n,sym);
const daysUntil = d => Math.ceil((new Date(d)-new Date(todayStr))/864e5);
const computeStatus = r => r.paid>=r.amount?"paid":r.paid>0?"partial":r.due<todayStr?"overdue":"pending";
const nextId = (list,pfx) => { const ns=list.map(x=>parseInt(x.id.replace(pfx+"-",""),10)).filter(n=>!isNaN(n)); return pfx+"-"+String((ns.length?Math.max(...ns):0)+1).padStart(3,"0"); };
const shortId = (id="") => {
  if(!id) return "—";
  if(id.startsWith("MPO-")) return id.replace(/^MPO-/,"#");
  // UUID from Supabase — show first 8 chars
  return "#"+id.slice(0,8).toUpperCase();
};
const campaignMonth = (dateStr="") => {
  if(!dateStr) return "—";
  try{ return new Date(dateStr.length===7?dateStr+"-01T12:00:00":dateStr+"T12:00:00").toLocaleDateString("en-NG",{month:"short",year:"numeric"});}
  catch{return "—";}
};
const tsNow = () => new Date().toLocaleString("en-NG",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});

// usePersisted removed — data layer replaced by Supabase hooks in function App()

const TAG_COLORS={create:"#EAF3DE",workflow:"#E6F1FB",payment:"#FAEEDA",reminder:"#EEEDFE",delete:"#FCEBEB",update:"#F1EFE8"};
const TAG_TEXT={create:"#3B6D11",workflow:"#185FA5",payment:"#854F0B",reminder:"#3C3489",delete:"#A32D2D",update:"#5F5E5A"};
const WF_STEPS=["draft","review","approved","sent"];
const WF_COLORS={draft:"badge-gray",review:"badge-amber",approved:"badge-blue",sent:"badge-green"};
const WF_NEXT={draft:"review",review:"approved",approved:"sent"};
const WF_LABELS={draft:"Draft",review:"In Review",approved:"Approved",sent:"Sent"};
const CH_COLORS={TV:"#534AB7",Print:"#185FA5",Radio:"#854F0B",Digital:"#3B6D11"};

/* ═══ S5-2: CURRENCIES ═══ */
const CURRENCIES={
  NGN:{symbol:"₦",name:"Nigerian Naira",  flag:"🇳🇬",rate:1},
  USD:{symbol:"$",name:"US Dollar",        flag:"🇺🇸",rate:0.00063},
  GBP:{symbol:"£",name:"British Pound",    flag:"🇬🇧",rate:0.00050},
  EUR:{symbol:"€",name:"Euro",             flag:"🇪🇺",rate:0.00058},
  GHS:{symbol:"₵",name:"Ghanaian Cedi",   flag:"🇬🇭",rate:0.0095},
  KES:{symbol:"Ksh",name:"Kenyan Shilling",flag:"🇰🇪",rate:0.083},
};
// Convert amount from source currency to display currency
const convertAmt = (amount, fromCcy, toCcy) => {
  if(fromCcy===toCcy) return amount;
  const ngnAmt = fromCcy==="NGN" ? amount : amount / CURRENCIES[fromCcy].rate;
  return toCcy==="NGN" ? ngnAmt : ngnAmt * CURRENCIES[toCcy].rate;
};
const fmtCcy = (amount, fromCcy="NGN", toCcy="NGN") => {
  const converted = convertAmt(amount, fromCcy, toCcy);
  const sym = CURRENCIES[toCcy]?.symbol || "₦";
  if(converted>=1e6) return sym+(converted/1e6).toFixed(2)+"M";
  if(converted>=1e3) return sym+(converted/1e3).toFixed(1)+"K";
  return sym+converted.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS});
};

/* ═══ SHARED COMPONENTS ═══ */
function WFBadge({s}){return <span className={`badge ${WF_COLORS[s]||"badge-gray"}`}>{WF_LABELS[s]||s}</span>;}
const MPO_STATUS_OPTIONS=["pending","active","completed"];
const MPO_STATUS_COLOR={pending:"#854F0B",active:"#3B6D11",completed:"#185FA5"};
const MPO_STATUS_BG={pending:"#FAEEDA",active:"#EAF3DE",completed:"#E6F1FB"};
function QuickStatusSelect({value,options,onChange,colorMap={},bgMap={},label=""}){
  const current=value||options[0]||"";
  return (
    <select
      className="form-input"
      value={current}
      aria-label={label||"Change status"}
      title={label||"Change status"}
      onClick={e=>e.stopPropagation()}
      onChange={e=>onChange(e.target.value)}
      style={{
        width:104,
        minWidth:0,
        height:24,
        padding:"1px 20px 1px 10px",
        fontSize:10,
        fontWeight:800,
        textTransform:"uppercase",
        borderRadius:999,
        border:`1px solid ${colorMap[current]||"var(--border-c)"}`,
        background:bgMap[current]||"var(--bg3)",
        color:colorMap[current]||"var(--text2)",
      }}
    >
      {options.map(s=><option key={s} value={s}>{s}</option>)}
    </select>
  );
}

function useToast(){
  const [ts,setTs]=useState([]);
  const show=useCallback((msg,type="success")=>{
    const id=Date.now();
    setTs(t=>[...t,{id,msg,type}]);
    setTimeout(()=>setTs(t=>t.map(x=>x.id===id?{...x,v:true}:x)),10);
    setTimeout(()=>setTs(t=>t.filter(x=>x.id!==id)),3400);
  },[]);
  return{ts,show};
}
function Toasts({ts}){return <div className="toast-wrap" aria-live="polite">{ts.map(t=><div key={t.id} className={`toast toast-${t.type} ${t.v?"show":""}`}>{t.msg}</div>)}</div>;}

function Toggle({on,onToggle,label}){
  return(
    <div style={{display:"flex",alignItems:"center",gap:10}}>
      {label&&<span style={{fontSize:13,color:"var(--text)"}}>{label}</span>}
      <div className="toggle-pill" style={{background:on?"var(--brand)":"var(--bg3)"}} onClick={onToggle}>
        <div className="toggle-thumb" style={{left:on?20:3}}/>
      </div>
    </div>
  );
}

/* ═══ SVG CHARTS ═══ */
function DonutChart({data,size=160}){
  const [hov,setHov]=useState(null);
  const [mounted,setMounted]=useState(false);
  useEffect(()=>{setTimeout(()=>setMounted(true),60);},[]);
  const total=data.reduce((a,d)=>a+d.value,0);
  const cx=size/2,cy=size/2,r=size*.35,sw=size*.14;
  let cum=-Math.PI/2;
  const slices=data.map((d)=>{
    const ang=total>0?(d.value/total)*2*Math.PI:.001;
    const sa=cum;cum+=ang;const ea=cum;
    const ir=r-sw/2,or=r+sw/2;
    const rp=`M ${cx+ir*Math.cos(sa)} ${cy+ir*Math.sin(sa)} A ${ir} ${ir} 0 ${ang>Math.PI?1:0} 1 ${cx+ir*Math.cos(ea)} ${cy+ir*Math.sin(ea)} L ${cx+or*Math.cos(ea)} ${cy+or*Math.sin(ea)} A ${or} ${or} 0 ${ang>Math.PI?1:0} 0 ${cx+or*Math.cos(sa)} ${cy+or*Math.sin(sa)} Z`;
    return{...d,rp,pct:total>0?Math.round(d.value/total*100):0};
  });
  const h=hov!==null?slices[hov]:null;
  return(
    <div style={{display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}>
      <svg width={size} height={size} style={{flexShrink:0}}>
        {slices.map((s,i)=><path key={i} d={s.rp} fill={s.color} opacity={hov===null||hov===i?1:.35} style={{cursor:"pointer",transition:"opacity .15s"}} onMouseEnter={()=>setHov(i)} onMouseLeave={()=>setHov(null)}/>)}
        <text x={cx} y={cy-7} textAnchor="middle" fontSize={10} fill="var(--text3)">{h?h.label:"Total"}</text>
        <text x={cx} y={cy+8} textAnchor="middle" fontSize={14} fontWeight="700" fill="var(--text)">{h?`${h.pct}%`:data.length}</text>
        <text x={cx} y={cy+20} textAnchor="middle" fontSize={9} fill="var(--text3)">{h?fmtK(h.value):"segments"}</text>
      </svg>
      <div style={{flex:1,minWidth:80}}>
        {slices.map((s,i)=>(
          <div key={i} className="legend-item" style={{opacity:hov===null||hov===i?1:.4,transition:"opacity .15s"}} onMouseEnter={()=>setHov(i)} onMouseLeave={()=>setHov(null)}>
            <div className="legend-dot" style={{background:s.color}}/><span style={{flex:1}}>{s.label}</span><strong style={{fontSize:11}}>{s.pct}%</strong>
          </div>
        ))}
      </div>
    </div>
  );
}
function BarChart({data,height=170,colors=["#534AB7","#D85A30"]}){
  const [mounted,setMounted]=useState(false);const [tip,setTip]=useState(null);
  useEffect(()=>{setTimeout(()=>setMounted(true),80);},[]);
  const isG=Array.isArray(data[0]?.values);
  const allV=isG?data.flatMap(d=>d.values):data.map(d=>d.value);
  const maxV=Math.max(...allV,1);
  const n=Math.max(data.length,1);
  const rotated=data.length>7;
  // pL accounts for Y-axis label width; pB accounts for rotated X-axis label depth
  const pL=64,pB=rotated?52:28,pT=14,pR=8;
  const W=Math.max(500,pL+4+n*(isG?58:46)),H=height;
  const pw=W-pL-pR,ph=H-pB-pT,gw=pw/n;
  const bc=isG?data[0].values.length:1,bw=Math.max(8,Math.min((gw-8)/bc,44));
  const tks=Array.from({length:5},(_,i)=>({v:Math.round(maxV*i/4),y:pT+ph*(1-i/4)}));
  // Rotated labels extend below the SVG by ≈ text_width × sin(30°). We pad the
  // container so that overflow:visible content is never clipped by the card.
  const extraPad=rotated?48:4;
  return(
    <div style={{position:"relative",overflowX:"auto",overflowY:"visible",paddingBottom:extraPad}}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",minWidth:W,height,overflow:"visible"}}>
        {tks.map((t,i)=><g key={i}><line x1={pL} y1={t.y} x2={W-pR} y2={t.y} stroke="var(--border-c)" strokeWidth=".5"/><text x={pL-6} y={t.y+3} textAnchor="end" fontSize={9} fill="var(--text3)">{fmtK(t.v)}</text></g>)}
        {data.map((d,gi)=>{
          const cx2=pL+gi*gw+gw/2,vals=isG?d.values:[d.value];
          const label=String(d.label||"");
          // For rotated labels show up to 14 chars (rotation gives more horizontal room)
          const short=rotated?(label.length>14?`${label.slice(0,13)}…`:label):(label.length>12?`${label.slice(0,11)}…`:label);
          // Anchor at middle so label is centered over its bar; -30° keeps text closer
          // to horizontal, reducing the vertical drop that causes bottom clipping
          return <g key={gi}>{vals.map((v,bi)=>{const bh=mounted?(v/maxV)*ph:0,bx=cx2-(bc*bw+(bc-1)*2)/2+bi*(bw+2),by=pT+ph-bh;return <rect key={bi} x={bx} y={by} width={bw} height={bh} rx={3} fill={colors[bi%colors.length]} style={{transition:"height .5s,y .5s",cursor:"pointer"}} onMouseEnter={()=>setTip({gx:(bx+bw/2)/W,gy:by/H,txt:`${label}: ${fmtK(v)}`,col:colors[bi%colors.length]})} onMouseLeave={()=>setTip(null)}/>;})}<text x={cx2} y={H-pB+12} textAnchor={rotated?"end":"middle"} transform={rotated?`rotate(-30 ${cx2} ${H-pB+12})`:undefined} fontSize={9} fill="var(--text3)"><title>{label}</title>{short}</text></g>;
        })}
      </svg>
      {tip&&<div className="viz-tooltip" style={{left:tip.gx*100+"%",top:tip.gy*100+"%",borderLeft:`3px solid ${tip.col}`}}>{tip.txt}</div>}
    </div>
  );
}

/* ═══ S5-5: ADVANCED VISUALISATIONS ═══ */

/* Activity Heatmap – shows MPO count per weekday×month */
function ActivityHeatmap({mpos}){
  const DAYS=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
  const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const [tip,setTip]=useState(null);
  // build counts grid [month][dow]
  const grid=Array.from({length:12},()=>Array(7).fill(0));
  mpos.forEach(m=>{
    const d=new Date(m.start);
    const mo=d.getMonth(),dow=(d.getDay()+6)%7; // 0=Mon
    grid[mo][dow]++;
  });
  const maxVal=Math.max(...grid.flat(),1);
  const cellW=34,cellH=20,padL=36,padT=20;
  const W=padL+7*cellW+10,H=padT+12*cellH+20;
  return(
    <div style={{position:"relative",overflowX:"auto"}}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",minWidth:300,height:H}}>
        {DAYS.map((d,i)=><text key={d} x={padL+i*cellW+cellW/2} y={14} textAnchor="middle" fontSize={9} fill="var(--text3)">{d}</text>)}
        {MONTHS.map((mo,mi)=>(
          <g key={mo}>
            <text x={padL-4} y={padT+mi*cellH+14} textAnchor="end" fontSize={9} fill="var(--text3)">{mo}</text>
            {DAYS.map((_,di)=>{
              const v=grid[mi][di],alpha=v>0?0.15+0.85*(v/maxVal):0.04;
              return <rect key={di} className="heatmap-cell" x={padL+di*cellW+2} y={padT+mi*cellH+2} width={cellW-4} height={cellH-4} rx={3}
                fill={v>0?`rgba(83,74,183,${alpha.toFixed(2)})`:"var(--bg3)"}
                onMouseEnter={e=>setTip({x:padL+di*cellW+cellW/2,y:padT+mi*cellH,txt:`${MONTHS[mi]} ${DAYS[di]}: ${v} MPO${v!==1?"s":""}`,W})}
                onMouseLeave={()=>setTip(null)}/>;
            })}
          </g>
        ))}
        {tip&&<text x={Math.min(tip.x,tip.W-80)} y={tip.y-4} fontSize={9} fill="var(--text)" fontWeight="600">{tip.txt}</text>}
      </svg>
      <div style={{display:"flex",alignItems:"center",gap:6,marginTop:8,fontSize:10,color:"var(--text3)"}}>
        <span>Less</span>
        {[.1,.3,.5,.75,1].map((a,i)=><div key={i} style={{width:12,height:12,borderRadius:2,background:`rgba(83,74,183,${a})`}}/>)}
        <span>More</span>
      </div>
    </div>
  );
}

/* Revenue Scatter — amount vs duration */
function RevenueScatter({mpos}){
  const [tip,setTip]=useState(null);
  const data=mpos.map(m=>{
    const days=(new Date(m.end)-new Date(m.start))/864e5;
    return{...m,days,x:days,y:m.amount};
  });
  const maxX=Math.max(...data.map(d=>d.x),1);
  const maxY=Math.max(...data.map(d=>d.y),1);
  const W=500,H=220,pL=48,pB=28,pT=16,pR=16;
  const pw=W-pL-pR,ph=H-pB-pT;
  const toSvgX=x=>pL+x/maxX*pw;
  const toSvgY=y=>pT+ph-(y/maxY*ph);
  return(
    <div style={{position:"relative"}}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height:H,overflow:"visible"}}>
        {[0,.25,.5,.75,1].map((t,i)=>(
          <g key={i}>
            <line x1={pL} y1={pT+ph*(1-t)} x2={W-pR} y2={pT+ph*(1-t)} stroke="var(--border-c)" strokeWidth=".5"/>
            <text x={pL-4} y={pT+ph*(1-t)+4} textAnchor="end" fontSize={8} fill="var(--text3)">{fmtK(maxY*t)}</text>
          </g>
        ))}
        {[0,.25,.5,.75,1].map((t,i)=>(
          <text key={i} x={pL+pw*t} y={H-8} textAnchor="middle" fontSize={8} fill="var(--text3)">{Math.round(maxX*t)}d</text>
        ))}
        {data.map((d,i)=>(
          <circle key={d.id} className="scatter-dot" cx={toSvgX(d.x)} cy={toSvgY(d.y)} r={8}
            fill={CH_COLORS[d.channel]||"#534AB7"} opacity={.75}
            onMouseEnter={()=>setTip({cx:toSvgX(d.x),cy:toSvgY(d.y),txt:`${d.campaign} · ${fmtK(d.amount)} · ${Math.round(d.days)}d`})}
            onMouseLeave={()=>setTip(null)}/>
        ))}
      </svg>
      {tip&&<div className="viz-tooltip" style={{left:tip.cx/W*100+"%",top:tip.cy/H*100+"%"}}>{tip.txt}</div>}
      <div style={{display:"flex",gap:12,marginTop:6,flexWrap:"wrap"}}>
        {Object.entries(CH_COLORS).map(([ch,c])=><div key={ch} style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:"var(--text2)"}}><div style={{width:8,height:8,borderRadius:"50%",background:c}}/>{ch}</div>)}
      </div>
    </div>
  );
}

/* Cash flow area chart */
function AreaChart({data,height=160,color="#534AB7"}){
  const [mounted,setMounted]=useState(false);
  useEffect(()=>{setTimeout(()=>setMounted(true),80);},[]);
  const [tip,setTip]=useState(null);
  const maxV=Math.max(...data.map(d=>d.value),1);
  const W=500,H=height,pL=8,pB=24,pT=12,pR=8,pw=W-pL-pR,ph=H-pB-pT;
  const pts=data.map((d,i)=>({x:pL+(data.length>1?i/(data.length-1):0.5)*pw,y:pT+ph*(1-d.value/maxV),...d}));
  const linePts=pts.map(p=>`${p.x},${mounted?p.y:pT+ph}`).join(" ");
  const areaPts=`${pL},${pT+ph} ${linePts} ${pL+pw},${pT+ph}`;
  return(
    <div style={{position:"relative"}}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height,overflow:"visible"}}>
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.25"/>
            <stop offset="100%" stopColor={color} stopOpacity="0.02"/>
          </linearGradient>
        </defs>
        <polygon points={areaPts} fill="url(#areaGrad)" style={{transition:"all .6s ease"}}/>
        <polyline points={linePts} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" style={{transition:"all .6s ease"}}/>
        {pts.map((p,i)=>(
          <g key={i}>
            <circle cx={p.x} cy={mounted?p.y:pT+ph} r={4} fill={color} style={{transition:"cy .6s ease"}}
              onMouseEnter={()=>setTip({x:p.x/W*100,y:(mounted?p.y:pT+ph)/H*100,txt:`${p.label}: ${fmtK(p.value)}`})}
              onMouseLeave={()=>setTip(null)}/>
            <text x={p.x} y={H-6} textAnchor="middle" fontSize={9} fill="var(--text3)">{p.label}</text>
          </g>
        ))}
      </svg>
      {tip&&<div className="viz-tooltip" style={{left:tip.x+"%",top:tip.y+"%"}}>{tip.txt}</div>}
    </div>
  );
}

/* ═══ S5-3: DOCUMENT ATTACHMENT ═══ */
const DOC_ICONS={"pdf":"📄","doc":"📝","docx":"📝","xls":"📊","xlsx":"📊","png":"🖼","jpg":"🖼","default":"📎"};
function docIcon(name){const ext=name.split(".").pop().toLowerCase();return DOC_ICONS[ext]||DOC_ICONS.default;}

function DocPanel({entityId,entityDocs,onSave,canEdit,workspaceId,currentUser}){
  const [drag,setDrag]=useState(false);
  const [uploading,setUploading]=useState(false);
  const [uploadErr,setUploadErr]=useState(null);
  const inputRef=useRef(null);

  const uploadFiles=async(files)=>{
    if(!files.length) return;
    setUploading(true);setUploadErr(null);
    const newDocs=[...entityDocs];
    for(const file of Array.from(files)){
      const docId=`doc-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
      const path=`${workspaceId||"shared"}/${entityId}/${docId}-${file.name}`;
      const {error}=await supabase.storage.from("documents").upload(path,file,{upsert:false});
      if(error){setUploadErr(`Upload failed: ${error.message}`);continue;}
      newDocs.push({id:docId,name:file.name,size:file.size,type:file.type,ts:tsNow(),uploadedBy:currentUser?.name||"You",path});
    }
    onSave(newDocs);
    setUploading(false);
  };

  const openDoc=async(doc)=>{
    if(!doc.path){
      // Legacy doc with no storage path — nothing to open
      return;
    }
    const {data,error}=await supabase.storage.from("documents").createSignedUrl(doc.path,3600);
    if(error||!data?.signedUrl){alert("Could not load file. It may have been deleted.");return;}
    window.open(data.signedUrl,"_blank");
  };

  const removeDoc=async(doc)=>{
    if(doc.path){
      await supabase.storage.from("documents").remove([doc.path]);
    }
    onSave(entityDocs.filter(d=>d.id!==doc.id));
  };

  const handleDrop=e=>{e.preventDefault();setDrag(false);uploadFiles(e.dataTransfer.files);};
  const handleInput=e=>uploadFiles(e.target.files);

  return(
    <div>
      <div style={{fontWeight:500,fontSize:13,marginBottom:12,color:"var(--text)"}}>Attachments ({entityDocs.length})</div>
      {canEdit&&(
        <>
          <div className={`doc-drop-zone ${drag?"drag":""}`}
            onDragOver={e=>{e.preventDefault();setDrag(true);}}
            onDragLeave={()=>setDrag(false)}
            onDrop={handleDrop}
            onClick={()=>!uploading&&inputRef.current?.click()}
            style={{opacity:uploading?0.6:1,cursor:uploading?"not-allowed":"pointer"}}>
            {uploading
              ? <><div style={{fontSize:20,marginBottom:6}}>⏳</div><div style={{fontSize:13}}>Uploading…</div></>
              : <><div style={{fontSize:24,marginBottom:6}}>📎</div><div style={{fontSize:13,fontWeight:500}}>Drop files here or click to browse</div><div style={{fontSize:11,marginTop:4,color:"var(--text3)"}}>PDF, Word, Excel, Images · max 50 MB</div></>
            }
          </div>
          <input ref={inputRef} type="file" multiple style={{display:"none"}} onChange={handleInput}/>
          {uploadErr&&<div style={{fontSize:11,color:"#A32D2D",marginTop:6}}>{uploadErr}</div>}
        </>
      )}
      {entityDocs.length===0&&<div style={{fontSize:12,color:"var(--text3)",textAlign:"center",padding:"16px 0"}}>No attachments yet</div>}
      {entityDocs.map(d=>(
        <div key={d.id} className="doc-item" style={{marginTop:8}}>
          <div className="doc-icon" style={{background:"var(--bg3)",cursor:d.path?"pointer":"default"}} onClick={()=>openDoc(d)}>{docIcon(d.name)}</div>
          <div style={{flex:1,minWidth:0,cursor:d.path?"pointer":"default"}} onClick={()=>openDoc(d)}>
            <div style={{fontSize:13,fontWeight:500,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",color:d.path?"var(--brand)":"var(--text)"}}>{d.name}</div>
            <div style={{fontSize:11,color:"var(--text3)"}}>{d.ts} · {d.uploadedBy} · {d.size?Math.round(d.size/1024)+"KB":""}</div>
          </div>
          {canEdit&&<button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={()=>removeDoc(d)} title="Remove">✕</button>}
        </div>
      ))}
    </div>
  );
}

/* ═══ S5-4: NOTIFICATION SYSTEM ═══ */
const NOTIF_ICONS={payment:"💰",overdue:"🔴",workflow:"📋",reminder:"🔔",create:"✨",system:"⚙️"};
const NOTIF_BG={payment:"#EAF3DE",overdue:"#FCEBEB",workflow:"#E6F1FB",reminder:"#EEEDFE",create:"#EAF3DE",system:"var(--bg3)"};

function buildNotifications(receivables,payables,mpos){
  const lR=receivables.map(r=>({...r,status:computeStatus(r)}));
  const lP=payables.map(p=>({...p,status:computeStatus(p)}));
  const notifs=[];
  lR.filter(r=>r.status==="overdue").forEach(r=>notifs.push({id:`n-ro-${r.id}`,type:"overdue",title:`Invoice Overdue`,body:`${r.id} · ${r.client} — balance ${fmt(r.amount-r.paid)}`,ts:"Just now",read:false}));
  lP.filter(p=>p.status==="overdue").forEach(p=>notifs.push({id:`n-po-${p.id}`,type:"overdue",title:`Payable Overdue`,body:`${p.id} · ${p.vendor} — ${fmt(p.amount-p.paid)} outstanding`,ts:"Just now",read:false}));
  mpos.filter(m=>m.exec==="delayed").forEach(m=>notifs.push({id:`n-md-${m.id}`,type:"workflow",title:`Campaign Delayed`,body:`${m.id} · ${m.campaign} execution is behind schedule`,ts:"1h ago",read:false}));
  notifs.push({id:"n-sys-1",type:"system",title:"MediaHub Stage 5 loaded",body:"All new features are active. Explore AI, multi-currency, and more.",ts:"Today",read:true});
  return notifs;
}

function NotificationPanel({notifications,onRead,onReadAll,onClose}){
  const unread=notifications.filter(n=>!n.read).length;
  return(
    <div className="notif-panel">
      <div className="notif-header">
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <span style={{fontWeight:600,fontSize:14}}>Notifications</span>
          {unread>0&&<span className="notif-badge">{unread}</span>}
        </div>
        <div style={{display:"flex",gap:8}}>
          {unread>0&&<button className="btn btn-sm btn-ghost" style={{fontSize:11}} onClick={onReadAll}>Mark all read</button>}
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>
      </div>
      <div className="notif-list">
        {notifications.length===0&&<div style={{padding:"24px",textAlign:"center",fontSize:12,color:"var(--text3)"}}>No notifications</div>}
        {notifications.map(n=>(
          <div key={n.id} className={`notif-item ${n.read?"":"unread"}`} onClick={()=>onRead(n.id)}>
            <div className="notif-icon-wrap" style={{background:NOTIF_BG[n.type]||"var(--bg3)"}}>{NOTIF_ICONS[n.type]||"📌"}</div>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontWeight:n.read?400:600,fontSize:13,color:"var(--text)"}}>{n.title}</div>
              <div style={{fontSize:11,color:"var(--text3)",marginTop:2,lineHeight:1.4}}>{n.body}</div>
              <div style={{fontSize:10,color:"var(--text3)",marginTop:4}}>{n.ts}</div>
            </div>
            {!n.read&&<div className="notif-unread-dot"/>}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ═══ S5-1: AI ASSISTANT ═══ */
function AIPanel(){
  return(
    <div className="ai-panel">
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:12}}>
        <span style={{fontSize:13,fontWeight:600,color:"var(--brand)"}}>✦ AI Assistant</span>
        <span className="badge badge-ai" style={{fontSize:10}}>Coming soon</span>
      </div>
      <div style={{fontSize:12,color:"var(--text3)"}}>AI-powered insights will be available in a future update.</div>
    </div>
  );
}

/* ═══ S5-6: SETTINGS PAGE ═══ */
/* ═══ USER PROFILE MODAL ═══ */
const AVATAR_COLORS=["#534AB7","#185FA5","#3B6D11","#A32D2D","#854F0B","#D85A30","#0E7C7B","#1a1a1a","#7B2D8B","#C0392B"];
function ProfileModal({user,onClose,toast}){
  const isAdmin=user?.role==="admin";
  const canEditRole=isAdmin;
  const [name,setName]=useState(user?.name||"");
  const [email,setEmail]=useState(user?.email||"");
  const [color,setColor]=useState(user?.color||"#534AB7");
  const [saving,setSaving]=useState(false);
  const initials=name.split(" ").filter(Boolean).map(w=>w[0].toUpperCase()).slice(0,2).join("")||"?";

  useEffect(()=>{
    setName(user?.name||"");
    setEmail(user?.email||"");
    setColor(user?.color||"#534AB7");
  },[user?.name,user?.email,user?.color]);

  const save=async()=>{
    if(!user?.id){toast("No user session","error");return;}
    setSaving(true);
    const {error}=await supabase.from("profiles").update({name,color,initials}).eq("id",user.id);
    if(error) toast("Save failed: "+error.message,"error");
    else{ toast("Profile updated — refresh to see changes","success"); onClose(); }
    setSaving(false);
  };

  return(
    <Modal title="My Profile" onClose={onClose}>
      <div style={{display:"flex",flexDirection:"column",gap:16}}>
        {/* Avatar preview */}
        <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:8,paddingBottom:16,borderBottom:"1px solid var(--border-c)"}}>
          <div style={{width:64,height:64,borderRadius:"50%",background:color,display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontWeight:800,fontSize:22,boxShadow:"0 4px 14px rgba(0,0,0,.18)"}}>{initials}</div>
          <div style={{fontSize:13,fontWeight:600,color:"var(--text)"}}>{name||"Your Name"}</div>
          <span className="badge" style={{textTransform:"capitalize",fontSize:10}}>{user?.role}</span>
        </div>

        {/* Fields */}
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          <FF id="pf-name" label="Full Name">
            <input id="pf-name" className="form-input" value={name} onChange={e=>setName(e.target.value)} placeholder="Your full name"/>
          </FF>
          <FF id="pf-email" label="Email Address">
            <input id="pf-email" className="form-input" value={email} disabled style={{opacity:.6,cursor:"not-allowed"}} title="Email is managed through your login"/>
            <div style={{fontSize:10,color:"var(--text3)",marginTop:3}}>Email changes require signing in again — contact your admin.</div>
          </FF>
        </div>

        {/* Avatar colour */}
        <div>
          <div style={{fontSize:11,fontWeight:600,color:"var(--text2)",marginBottom:8}}>Avatar Colour</div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
            {AVATAR_COLORS.map(c=>(
              <div key={c} onClick={()=>setColor(c)} style={{
                width:28,height:28,borderRadius:"50%",background:c,cursor:"pointer",
                border:color===c?"3px solid var(--text)":"3px solid transparent",
                boxSizing:"border-box",transition:"border-color .15s",flexShrink:0,
              }}/>
            ))}
          </div>
        </div>

        {canEditRole?(
          <FF id="pf-role" label="Role">
            <select id="pf-role" className="form-input" value={user?.role||"viewer"} onChange={async e=>{
              const newRole=e.target.value;
              const {error}=await supabase.from("profiles").update({role:newRole,permissions:ROLE_PERMISSIONS[newRole]||[]}).eq("id",user.id);
              if(error) toast("Role update failed: "+error.message,"error");
              else toast("Role updated — refresh to apply","success");
            }}>
              {(isAdmin?["admin","manager","viewer","client"]:["manager","viewer","client"]).map(r=><option key={r} value={r} style={{textTransform:"capitalize"}}>{r.charAt(0).toUpperCase()+r.slice(1)}</option>)}
            </select>
          </FF>
        ):(
          <div style={{fontSize:11,color:"var(--text3)",padding:"8px 10px",background:"var(--bg3)",borderRadius:8}}>
            Role changes must be made by an Admin from the Users page.
          </div>
        )}

        <div style={{display:"flex",gap:8,justifyContent:"flex-end",paddingTop:8,borderTop:"1px solid var(--border-c)"}}>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>{saving?"Saving…":"Save Profile"}</button>
        </div>
      </div>
    </Modal>
  );
}

const SettingsPage = React.memo(function SettingsPage({settings,setSettings,user,toast,auditLog}){
  const hasAccess=user?.permissions?.includes("settings")||user?.permissions?.includes("audit")||user?.permissions?.includes("users");
  if(!hasAccess) return <div className="role-lock">🔒 Your role ({user.role}) does not have access to this section.</div>;
  return <SettingsContent settings={settings} setSettings={setSettings} toast={toast} user={user} auditLog={auditLog}/>;
});
function SettingsContent({settings,setSettings,toast,user,auditLog}){
  const set=(k,v)=>setSettings(s=>({...s,[k]:v}));
  const [saving,setSaving]=useState(false);
  const [inviteCode,setInviteCode]=useState<string|null>(null);
  const [regenLoading,setRegenLoading]=useState(false);

  const canGeneral=user?.permissions?.includes("settings");
  const canAudit=user?.permissions?.includes("audit");
  const canUsers=user?.permissions?.includes("users");
  const TABS=[
    canGeneral&&{id:"general",label:"General"},
    canAudit&&{id:"audit",label:"Audit Log"},
    canUsers&&{id:"users",label:"Users"},
  ].filter(Boolean) as {id:string;label:string}[];
  const [tab,setTab]=useState(TABS[0]?.id||"general");

  useEffect(()=>{
    if(!user?.workspace_id) return;
    supabase.from("workspaces").select("invite_code").eq("id",user.workspace_id).single()
      .then(({data})=>{ if(data?.invite_code) setInviteCode(data.invite_code); });
  },[user?.workspace_id]);

  const regenCode=async()=>{
    if(!confirm("Regenerate invite code? The old code will stop working immediately.")) return;
    setRegenLoading(true);
    const {data,error}=await supabase.rpc("regenerate_workspace_invite_code",{ws_id:user?.workspace_id});
    if(error) toast("Failed: "+error.message,"error");
    else { setInviteCode(data); toast("New invite code generated","success"); }
    setRegenLoading(false);
  };

  const saveToSupabase=async()=>{
    if(!user?.workspace_id){toast("No workspace linked","error");return;}
    setSaving(true);
    const {error}=await supabase.from("workspaces").update({
      name: settings.companyName||undefined,
      brand_color: settings.brandColor,
      settings,
    }).eq("id",user.workspace_id);
    if(error) toast("Save failed: "+error.message,"error");
    else toast("Settings saved","success");
    setSaving(false);
  };
  const BRAND_COLORS=["#534AB7","#185FA5","#3B6D11","#A32D2D","#854F0B","#1a1a1a","#D85A30","#0E7C7B"];
  const FISCAL_MONTHS=["January","February","March","April","May","June","July","August","September","October","November","December"];
  return(
    <div>
      {TABS.length>1&&(
        <div className="tabs" style={{marginBottom:16}}>
          {TABS.map(t=><button key={t.id} className={`tab ${tab===t.id?"active":""}`} onClick={()=>setTab(t.id)}>{t.label}</button>)}
        </div>
      )}
      {tab==="general"&&canGeneral&&(
      <div style={{maxWidth:680}}>
      <div className="settings-section">
        <div className="settings-section-title">Company Profile</div>
        <div className="form-grid">
          <FF id="cname" label="Company Name"><input id="cname" className="form-input" value={settings.companyName||""} onChange={e=>set("companyName",e.target.value)}/></FF>
          <FF id="cemail" label="Contact Email"><input id="cemail" type="email" className="form-input" value={settings.companyEmail||""} onChange={e=>set("companyEmail",e.target.value)}/></FF>
        </div>
        <FF id="caddr" label="Address"><input id="caddr" className="form-input" value={settings.address||""} onChange={e=>set("address",e.target.value)}/></FF>
        <div className="form-grid">
          <FF id="cphone" label="Phone"><input id="cphone" className="form-input" value={settings.phone||""} onChange={e=>set("phone",e.target.value)}/></FF>
          <FF id="creg" label="Registration Number"><input id="creg" className="form-input" value={settings.regNumber||""} onChange={e=>set("regNumber",e.target.value)}/></FF>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-title">Branding</div>
        <div className="settings-row">
          <div><div className="settings-label">Brand Colour</div><div className="settings-desc">Used in buttons, active states, and charts</div></div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
            {BRAND_COLORS.map(c=>(
              <div key={c} className="color-swatch" style={{background:c,borderColor:settings.brandColor===c?c:"transparent"}} onClick={()=>{set("brandColor",c);document.documentElement.style.setProperty("--brand",c);document.documentElement.style.setProperty("--brand-dark",c+"cc");toast("Brand colour updated");}}/>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Preview</div></div>
          <div style={{display:"flex",gap:8,alignItems:"center"}}>
            <div className="brand-preview" style={{background:settings.brandColor||"var(--brand)",width:100}}>MediaHub</div>
            <span className="badge" style={{background:settings.brandColor+"22",color:settings.brandColor}}>active</span>
          </div>
        </div>
        <FF id="ctag" label="Agency Tagline (shown on invoices)"><input id="ctag" className="form-input" value={settings.tagline||""} onChange={e=>set("tagline",e.target.value)} placeholder="Media Agency Platform · Lagos, Nigeria"/></FF>
        <div className="settings-row">
          <div>
            <div className="settings-label">Company Logo</div>
            <div className="settings-desc">Embedded in all PDF and Excel report exports</div>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
            {settings.logoDataUrl&&(
              <img src={settings.logoDataUrl} alt="Logo" style={{height:40,maxWidth:120,objectFit:"contain",borderRadius:4,border:"1px solid var(--border-c)",padding:4,background:"#fff"}}/>
            )}
            <label style={{cursor:"pointer"}}>
              <span className="btn btn-sm btn-ghost">{settings.logoDataUrl?"Change Logo":"Upload Logo"}</span>
              <input type="file" accept="image/*" style={{display:"none"}} onChange={e=>{
                const file=e.target.files?.[0];if(!file)return;
                const reader=new FileReader();
                reader.onload=ev=>{ set("logoDataUrl",ev.target?.result as string); };
                reader.readAsDataURL(file);
              }}/>
            </label>
            {settings.logoDataUrl&&<button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={()=>set("logoDataUrl","")}>Remove</button>}
          </div>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-title">Financial Settings</div>
        <div className="settings-row">
          <div><div className="settings-label">Default Currency</div><div className="settings-desc">Primary currency for new transactions</div></div>
          <select className="form-input" style={{width:"auto"}} value={settings.defaultCurrency||"NGN"} onChange={e=>set("defaultCurrency",e.target.value)}>
            {Object.entries(CURRENCIES).map(([k,v])=><option key={k} value={k}>{v.flag} {k} — {v.name}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Fiscal Year Start</div><div className="settings-desc">First month of your financial year</div></div>
          <select className="form-input" style={{width:"auto"}} value={settings.fiscalYearStart||"January"} onChange={e=>set("fiscalYearStart",e.target.value)}>
            {FISCAL_MONTHS.map(m=><option key={m}>{m}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Tax Rate (%)</div><div className="settings-desc">Default VAT/tax applied on invoices</div></div>
          <input type="number" className="form-input" style={{width:80}} min="0" max="50" value={settings.taxRate||7.5} onChange={e=>set("taxRate",Number(e.target.value))}/>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">WHT Rate (%)</div><div className="settings-desc">Withholding tax auto-deducted from RO net total before payment</div></div>
          <input type="number" className="form-input" style={{width:80}} min="0" max="30" value={settings.whtRate??5} onChange={e=>set("whtRate",Number(e.target.value))}/>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Payment Terms (days)</div><div className="settings-desc">Default net days on new invoices</div></div>
          <select className="form-input" style={{width:"auto"}} value={settings.paymentTerms||30} onChange={e=>set("paymentTerms",Number(e.target.value))}>
            {[7,14,21,30,45,60,90].map(d=><option key={d} value={d}>Net {d}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Decimal Places</div><div className="settings-desc">Number of decimal places shown for rates and money amounts across the app</div></div>
          <select className="form-input" style={{width:"auto"}} value={settings.decimalPlaces??2} onChange={e=>set("decimalPlaces",Number(e.target.value))}>
            {[0,1,2,3,4].map(d=><option key={d} value={d}>{d}</option>)}
          </select>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-title">Notifications & Reminders</div>
        {[
          {k:"notifOverdue",label:"Overdue alerts",desc:"Notify when invoices/payables pass due date"},
          {k:"notifUpcoming",label:"7-day warnings",desc:"Alert 7 days before due date"},
          {k:"notifWorkflow",label:"Workflow updates",desc:"Notify when invoice status advances"},
          {k:"notifAI",label:"AI insights",desc:"Weekly AI-generated financial summary"},
        ].map(opt=>(
          <div key={opt.k} className="settings-row">
            <div><div className="settings-label">{opt.label}</div><div className="settings-desc">{opt.desc}</div></div>
            <Toggle on={settings[opt.k]!==false} onToggle={()=>set(opt.k,settings[opt.k]===false?true:false)}/>
          </div>
        ))}
      </div>

      <div className="settings-section">
        <div className="settings-section-title">Access &amp; Invites</div>
        <div className="settings-row">
          <div>
            <div className="settings-label">Workspace Invite Code</div>
            <div className="settings-desc">Share this code with new team members so they can register and join your workspace</div>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            {inviteCode?(
              <>
                <span style={{fontFamily:"monospace",fontSize:18,fontWeight:700,letterSpacing:"0.15em",background:"var(--bg3)",padding:"6px 14px",borderRadius:8,border:"1px solid var(--border-c)",userSelect:"all"}}>{inviteCode}</span>
                <button className="btn btn-sm btn-ghost" onClick={()=>{navigator.clipboard.writeText(inviteCode);toast("Invite code copied","success");}}>Copy</button>
                {user?.role==="admin"&&<button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={regenCode} disabled={regenLoading}>{regenLoading?"…":"Regenerate"}</button>}
              </>
            ):(
              <span style={{fontSize:12,color:"var(--text3)"}}>Loading…</span>
            )}
          </div>
        </div>
      </div>

      <div style={{display:"flex",gap:8,marginTop:8,flexWrap:"wrap"}}>
        <button className="btn btn-primary" onClick={saveToSupabase} disabled={saving}>
          {saving?"Saving…":"Save Changes"}
        </button>
        <button className="btn btn-ghost" onClick={()=>{if(confirm("Reset all settings to defaults?")){setSettings(DEFAULT_SETTINGS);toast("Settings reset — click Save to persist","info");}}}>Reset Defaults</button>
      </div>
      <div style={{fontSize:11,color:"var(--text3)",marginTop:8}}>Settings are saved to your workspace and shared with all team members.</div>
      </div>
      )}
      {tab==="audit"&&canAudit&&<AuditContent auditLog={auditLog}/>}
      {tab==="users"&&canUsers&&<UsersContent currentUser={user} toast={toast}/>}
    </div>
  );
}

const DEFAULT_SETTINGS={
  companyName:"MediaHub Nigeria",companyEmail:"hello@mediahub.ng",
  address:"14 Adeyemi Bero Crescent, Wuse 2, Abuja",phone:"+234 812 000 0000",
  regNumber:"RC 1234567",tagline:"Media Agency Platform · Lagos, Nigeria",
  brandColor:"#534AB7",fiscalYearStart:"January",
  taxRate:7.5,whtRate:5,paymentTerms:30,defaultCurrency:"NGN",decimalPlaces:2,
  notifOverdue:true,notifUpcoming:true,notifWorkflow:true,notifAI:false,
  revenueTarget:25000000,collectionTarget:90,campaignTarget:8,newClientsTarget:4,
  revTargets:{} as Record<string,number>,
  revYear:new Date().getFullYear(),
};

/* ═══ DASHBOARD ═══ */
const Dashboard = React.memo(function Dashboard({mpos,ros,clients,receivables,payables,setPage,settings,toast,onOnboard,budgets,payables2,crmPanel}){
  const lR=receivables.map(r=>({...r,status:computeStatus(r)}));
  const lP=payables.map(p=>({...p,status:computeStatus(p)}));
  const dCcy=settings.defaultCurrency||"NGN";
  const whtRate=Number(settings?.whtRate??5);
  const mpoById=useMemo(()=>new Map((mpos||[]).map((m:any)=>[m.id,m])),[mpos]);
  const roValue=(ro:any)=>convertAmt(calcRoTotals(ro,whtRate).amountPayable,ro.currency||"NGN",dCcy);
  const roAgency=(ro:any)=>{
    const linkedMpo=mpoById.get(ro.mpoId);
    const registeredAgency=(clients||[]).find((c:any)=>c.type==="Agency"&&(c.brands||[]).some((b:any)=>b.name===ro.client));
    return registeredAgency?.name||linkedMpo?.agency||"No Agency";
  };
  const totalSpend=(ros||[]).reduce((a:number,ro:any)=>a+roValue(ro),0);
  const totalRoSpots=(ros||[]).reduce((a:number,ro:any)=>a+sumRoScheduleSpots(ro),0);
  const outstanding=lR.reduce((a,r)=>a+convertAmt(r.amount-r.paid,r.currency||"NGN",dCcy),0);
  const sym=CURRENCIES[dCcy]?.symbol||"₦";
  const overBudgetCount=(budgets||[]).filter(b=>{
    const spent=(payables2||[]).filter(p=>p.mpo===b.mpoId).reduce((a,p)=>a+p.paid,0);
    return spent>b.budget;
  }).length;

  /* ── current year & month values ── */
  const now=new Date(todayStr);
  const curYear=now.getFullYear();
  const curMoStr=String(now.getMonth()+1).padStart(2,"0");
  const monthKey=`${curYear}-${curMoStr}`;
  const monthName=now.toLocaleString("en-NG",{month:"short"});
  const roMonth=(ro:any)=>ro.campaignMonth||ro.start?.slice(0,7)||"";
  const yearRoVal=useMemo(()=>(ros||[]).filter((ro:any)=>roMonth(ro).startsWith(`${curYear}`)).reduce((a:number,ro:any)=>a+roValue(ro),0),[ros,dCcy,whtRate]);
  const monthRoVal=useMemo(()=>(ros||[]).filter((ro:any)=>roMonth(ro)===monthKey).reduce((a:number,ro:any)=>a+roValue(ro),0),[ros,dCcy,whtRate]);

  const donutData=[{label:"Draft",value:(ros||[]).filter((ro:any)=>ro.status==="draft").length,color:"#8A8A8A"},{label:"Sent",value:(ros||[]).filter((ro:any)=>ro.status==="sent").length,color:"#854F0B"},{label:"Confirmed",value:(ros||[]).filter((ro:any)=>ro.status==="confirmed").length,color:"#3B6D11"},{label:"Executed",value:(ros||[]).filter((ro:any)=>ro.status==="executed").length,color:"#185FA5"}].filter(d=>d.value>0);
  const monthly=useMemo(()=>{
    const last12=Array.from({length:12},(_,i)=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-(11-i));return d.toISOString().slice(0,7);});
    const mlbl=(k:string)=>new Date(k+"-01T12:00:00").toLocaleDateString("en-NG",{month:"short",year:"2-digit"});
    return last12.map(k=>{
      const rr=(ros||[]).filter((ro:any)=>(ro.campaignMonth||ro.start?.slice(0,7))===k);
      return{label:mlbl(k),value:rr.reduce((a:number,ro:any)=>a+convertAmt(calcRoTotals(ro,whtRate).amountPayable,ro.currency||"NGN",dCcy),0)};
    });
  },[ros,dCcy,whtRate]);
  const topClientSpend=useMemo(()=>Object.values((ros||[]).reduce((acc:any,ro:any)=>{
    const name=ro.client||"Unassigned";
    acc[name]=acc[name]||{name,amount:0,orders:0,spots:0};
    acc[name].amount+=convertAmt(calcRoTotals(ro,whtRate).amountPayable,ro.currency||"NGN",dCcy);
    acc[name].orders+=1;
    acc[name].spots+=sumRoScheduleSpots(ro);
    return acc;
  },{})).sort((a:any,b:any)=>b.amount-a.amount).slice(0,5),[ros,dCcy,whtRate]);
  const spendByAgency=useMemo(()=>Object.values((ros||[]).reduce((acc:any,ro:any)=>{
    const name=roAgency(ro);
    acc[name]=acc[name]||{name,amount:0,orders:0,spots:0};
    acc[name].amount+=convertAmt(calcRoTotals(ro,whtRate).amountPayable,ro.currency||"NGN",dCcy);
    acc[name].orders+=1;
    acc[name].spots+=sumRoScheduleSpots(ro);
    return acc;
  },{})).sort((a:any,b:any)=>b.amount-a.amount).slice(0,6),[ros,dCcy,whtRate,clients,mpoById]);
  const recentRos=[...(ros||[])].sort((a:any,b:any)=>String(b.start||b.campaignMonth||"").localeCompare(String(a.start||a.campaignMonth||""))).slice(0,6);

  const SC=(p:{label:string;value:string|number;sub?:string;trend?:string;trendDown?:boolean;accent:string;valueColor?:string})=>(
    <div style={{background:"var(--surface)",borderRadius:"var(--radius-md)",border:"var(--border)",boxShadow:"0 1px 6px rgba(0,0,0,.06)",padding:"14px 16px",borderLeft:`3px solid ${p.accent}`}}>
      <div style={{fontSize:12,color:"var(--text3)",marginBottom:4}}>{p.label}</div>
      <div style={{fontSize:20,fontWeight:600,color:p.valueColor||"var(--text)",lineHeight:1.2}}>{p.value}</div>
      {p.sub&&<div style={{fontSize:11,color:"var(--text3)",marginTop:3}}>{p.sub}</div>}
      {p.trend&&<div style={{fontSize:11,fontWeight:500,marginTop:3,color:p.trendDown?"#A32D2D":"#3B6D11"}}>{p.trend}</div>}
    </div>
  );

  return(
    <div>
      {dCcy!=="NGN"&&<div style={{display:"flex",alignItems:"center",gap:8,marginBottom:12,fontSize:12,color:"var(--text3)"}}>
        <span>Displaying in</span><span className="rate-tag">{CURRENCIES[dCcy]?.flag} {dCcy}</span>
        <span>· 1 NGN = {CURRENCIES[dCcy]?.rate?.toFixed(5)} {dCcy}</span>
      </div>}
      {onOnboard&&(
        <div style={{background:"linear-gradient(135deg,var(--brand-light),rgba(83,74,183,.03))",border:"0.5px solid rgba(83,74,183,.2)",borderRadius:"var(--radius-lg)",padding:"14px 20px",marginBottom:16,display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}>
          <div style={{flex:1}}><div style={{fontWeight:600,fontSize:13,color:"var(--brand)"}}>✦ Onboard a new client</div><div style={{fontSize:11,color:"var(--text3)",marginTop:1}}>Guided wizard — client, campaign & invoice in 4 steps</div></div>
          <button className="btn btn-primary btn-sm" onClick={onOnboard}>Start →</button>
        </div>
      )}
      <div className="stat-grid" style={{gridTemplateColumns:"repeat(6,1fr)"}}>
        <SC label="Total RO Value"      value={fmtK(totalSpend,sym)}   sub={`${(ros||[]).length} release orders · ${totalRoSpots} spots`} accent="#534AB7"/>
        <SC label="Confirmed ROs"       value={(ros||[]).filter((ro:any)=>ro.status==="confirmed").length} sub={`${(ros||[]).filter((ro:any)=>ro.status==="sent").length} sent`} accent="#3B6D11"/>
        <SC label="Receivables Due"     value={fmtK(outstanding,sym)}  sub={`${lR.filter(r=>r.status==="overdue").length} overdue`} trend="↓ action needed" trendDown accent="#854F0B"/>
        <SC label="Budget Health"       value={overBudgetCount>0?`${overBudgetCount} over`:"On track"} sub={`${(budgets||[]).length} budgets tracked`} accent={overBudgetCount>0?"#A32D2D":"#F5C97A"} valueColor={overBudgetCount>0?"#A32D2D":"#3B6D11"}/>
        <SC label={`${curYear} RO Value`}       value={fmtK(yearRoVal,sym)}   sub={`Jan – Dec ${curYear}`} accent="#185FA5"/>
        <SC label={`${monthName} RO Value`}     value={fmtK(monthRoVal,sym)}  sub={`${monthKey}`} accent="#534AB7"/>
      </div>
      {crmPanel}
      <div className="grid2">
        <div className="card"><div className="card-header"><span className="card-title">RO Status</span></div><DonutChart data={donutData} size={148}/></div>
        <div className="card"><div className="card-header"><span className="card-title">Monthly RO Value Trend</span></div><AreaChart data={monthly} height={148} color="#534AB7"/></div>
      </div>
      <div className="grid2">
        <div className="card">
          <div className="card-header"><span className="card-title">Top Client RO Spend</span></div>
          {topClientSpend.length===0?(
            <div style={{padding:18,textAlign:"center",fontSize:12,color:"var(--text3)"}}>No client spend yet</div>
          ):(
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              {topClientSpend.map((client:any,index:number)=>{
                const share=totalSpend>0?Math.round((client.amount/totalSpend)*100):0;
                const colors=["#534AB7","#185FA5","#3B6D11","#854F0B","#D85A30"];
                const color=colors[index%colors.length];
                return(
                  <div key={client.name} style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) auto",gap:10,alignItems:"center"}}>
                    <div style={{minWidth:0}}>
                      <div style={{display:"flex",alignItems:"center",gap:8,minWidth:0}}>
                        <span style={{width:20,height:20,borderRadius:6,background:`${color}18`,color,fontSize:11,fontWeight:800,display:"inline-flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>{index+1}</span>
                        <span style={{fontSize:13,fontWeight:700,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{client.name}</span>
                      </div>
                      <div style={{display:"flex",alignItems:"center",gap:8,marginTop:6}}>
                        <div style={{height:6,background:"var(--bg3)",borderRadius:99,overflow:"hidden",flex:1}}><div style={{height:"100%",width:`${share}%`,background:color,borderRadius:99}}/></div>
                        <span style={{fontSize:10,color:"var(--text3)",minWidth:30,textAlign:"right"}}>{share}%</span>
                      </div>
                    </div>
                    <div style={{textAlign:"right"}}>
                      <div style={{fontSize:14,fontWeight:800,color:"var(--text)"}}>{fmtK(client.amount,sym)}</div>
                      <div style={{fontSize:10,color:"var(--text3)",marginTop:2}}>{client.orders} RO{client.orders!==1?"s":""} · {client.spots} spots</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-header"><span className="card-title">RO Spend by Agency</span></div>
          {spendByAgency.length===0?(
            <div style={{padding:18,textAlign:"center",fontSize:12,color:"var(--text3)"}}>No agency spend yet</div>
          ):(
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              {spendByAgency.map((agency:any,index:number)=>{
                const share=totalSpend>0?Math.round((agency.amount/totalSpend)*100):0;
                const colors=["#3B6D11","#534AB7","#185FA5","#854F0B","#D85A30","#A32D2D"];
                const color=colors[index%colors.length];
                return(
                  <div key={agency.name}>
                    <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",gap:10,marginBottom:5}}>
                      <div style={{fontSize:13,fontWeight:700,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{agency.name}</div>
                      <div style={{fontSize:13,fontWeight:800,color:"var(--text)",whiteSpace:"nowrap"}}>{fmtK(agency.amount,sym)}</div>
                    </div>
                    <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) 42px",gap:8,alignItems:"center"}}>
                      <div style={{height:8,background:"var(--bg3)",borderRadius:99,overflow:"hidden"}}><div style={{height:"100%",width:`${share}%`,background:color,borderRadius:99}}/></div>
                      <div style={{fontSize:10,color:"var(--text3)",textAlign:"right"}}>{share}%</div>
                    </div>
                    <div style={{fontSize:10,color:"var(--text3)",marginTop:3}}>{agency.orders} RO{agency.orders!==1?"s":""} · {agency.spots} spots</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div className="card">
        <div className="card-header"><span className="card-title">Recent Release Orders</span><button className="btn btn-sm btn-primary" onClick={()=>setPage("mpo")}>View ROs</button></div>
        <div style={{overflow:"auto"}}><table><thead><tr><th>ID</th><th>Agency</th><th>Client</th><th>Vendor</th><th>Campaign</th><th>Spots</th><th>RO Value</th><th>Month</th><th>Status</th></tr></thead>
          <tbody>{recentRos.length===0?<tr className="empty-row"><td colSpan={9}>No Release Orders found</td></tr>:recentRos.map((ro:any)=>{
            const value=roValue(ro);
            return(
            <tr key={ro.id}>
              <td style={{fontFamily:"monospace",fontSize:11}}>{ro.id}</td>
              <td style={{fontSize:12,color:"var(--text2)"}}>{roAgency(ro)}</td>
              <td style={{fontSize:12}}>{ro.client}</td>
              <td style={{fontSize:12,color:"var(--text2)"}}>{ro.vendor}</td>
              <td style={{fontSize:12,color:"var(--text2)"}}>{ro.campaign}</td>
              <td style={{fontSize:12,textAlign:"center"}}>{sumRoScheduleSpots(ro)||"—"}</td>
              <td style={{fontWeight:500,fontSize:12}}>{fmtK(value,sym)}</td>
              <td style={{fontSize:11,color:"var(--text3)"}}>{campaignMonth(ro.campaignMonth||ro.start)}</td>
              <td><SBadge s={ro.status}/></td>
            </tr>
          );})}</tbody>
        </table></div>
      </div>
    </div>
  );
});

/* ═══ SCHEDULING PAGE (MPO + RO) ═══ */
const RO_DRAFTS_KEY="mh_drafts_ro";
const MPO_DRAFTS_KEY="mh_drafts_mpo";
const getDrafts=(key:string):any[]=>{try{const s=localStorage.getItem(key);return s?JSON.parse(s):[];}catch{return[];}};
const upsertDraft=(key:string,draft:any)=>{try{const arr=getDrafts(key);const i=arr.findIndex((d:any)=>d.id===draft.id);if(i>=0)arr[i]=draft;else arr.push(draft);localStorage.setItem(key,JSON.stringify(arr));}catch{}};
const removeDraft=(key:string,id:string)=>{try{localStorage.setItem(key,JSON.stringify(getDrafts(key).filter((d:any)=>d.id!==id)));}catch{}};
const draftLabel=(form:any)=>{const p=[form?.client,form?.campaign].filter(Boolean);return p.length?p.join(" — "):"Untitled draft";};
const timeAgo=(iso:string)=>{const ms=Date.now()-new Date(iso).getTime();const mn=Math.floor(ms/60000);if(mn<1)return"just now";if(mn<60)return`${mn}m ago`;const hr=Math.floor(mn/60);if(hr<24)return`${hr}h ago`;return`${Math.floor(hr/24)}d ago`;};

function normalizeMpoScheduleRow(row:any={},fallback:any={},id:any=""){
  const month=row.month || row.campaignMonth || row.start?.slice?.(0,7) || fallback.month || fallback.start?.slice?.(0,7) || "";
  const bounds=getMonthBounds(month);
  return {
    id: row.id || id || `mpo-sch-${Date.now()}`,
    spots: Number(row.spots)||0,
    rate: Number(row.rate)||0,
    discount: Number(row.discount)||0,
    agencyCommission: Number(row.agencyCommission)||0,
    materialDuration: Number(row.materialDuration||fallback.materialDuration)||30,
    month,
    start: row.start || bounds.start,
    end: row.end || bounds.end,
  };
}

function getMpoScheduleRows(mpo:any={}){
  const primary=normalizeMpoScheduleRow({
    id:"primary",
    spots:mpo.spots,
    rate:mpo.rate,
    discount:mpo.discount,
    agencyCommission:mpo.agencyCommission,
    materialDuration:mpo.materialDuration,
    month:mpo.month || mpo.start?.slice?.(0,7),
    start:mpo.start,
    end:mpo.end,
  },mpo,"primary");
  const extras=(mpo.extraScheduleRows||[])
    .map((row:any,index:number)=>normalizeMpoScheduleRow(row,primary,`extra-${index+1}`))
    .filter((row:any)=>row.spots>0||row.rate>0||row.month);
  return [primary,...extras];
}

// Each MPO schedule row covers one whole calendar month (row.start/row.end).
// An MPO's top-level start/end only reflect the primary row's month, so — like
// ROs — a multi-month MPO (via extraScheduleRows on other months) needs its
// rows checked individually against a from/to filter rather than the MPO's
// own start/end fields.
function mpoScheduleRowInRange(row:any,from:string,to:string){
  if(!from&&!to) return true;
  const start=row.start||"";
  const end=row.end||start;
  if(from&&end&&end<from) return false;
  if(to&&start&&start>to) return false;
  return true;
}

function getMpoScheduleRowsInRange(mpo:any,from:string,to:string){
  return getMpoScheduleRows(mpo).filter((row:any)=>mpoScheduleRowInRange(row,from,to));
}

function mpoHasScheduleActivityInRange(mpo:any,from:string,to:string){
  if(!from&&!to) return true;
  return getMpoScheduleRowsInRange(mpo,from,to).some((row:any)=>(Number(row.spots)||0)>0);
}

function calcMpoRowTotals(row:any,vatRate=0){
  const spots=Number(row.spots)||0;
  const rate=Number(row.rate)||0;
  const discount=Number(row.discount)||0;
  const agencyCommission=Number(row.agencyCommission)||0;
  const gross=spots*rate;
  const discountAmount=gross*(discount/100);
  const afterDiscount=gross-discountAmount;
  const agencyCommissionAmount=afterDiscount*(agencyCommission/100);
  const net=afterDiscount-agencyCommissionAmount;
  const vat=net*((Number(vatRate)||0)/100);
  const total=net+vat;
  return {gross,discountAmount,agencyCommissionAmount,net,vat,total};
}

function calcMpoTotals(rows:any[]=[],vatRate=0){
  return rows.reduce((acc:any,row:any)=>{
    const t=calcMpoRowTotals(row,vatRate);
    acc.spots+=(Number(row.spots)||0);
    acc.gross+=t.gross;
    acc.discountAmount+=t.discountAmount;
    acc.agencyCommissionAmount+=t.agencyCommissionAmount;
    acc.net+=t.net;
    acc.vat+=t.vat;
    acc.total+=t.total;
    return acc;
  },{spots:0,gross:0,discountAmount:0,agencyCommissionAmount:0,net:0,vat:0,total:0});
}

function mpoScheduleLabel(mpo:any){
  const rows=getMpoScheduleRows(mpo).filter((row:any)=>row.spots>0||row.rate>0||row.month);
  return rows.length>1?`${rows.length} schedules`:`${Number(rows[0]?.materialDuration||30)}s`;
}

function printMPO(m:any,settings:any){
  const sym=CURRENCIES[m.currency||"NGN"]?.symbol||"₦";
  const fa=(n:number)=>sym+Number(n).toLocaleString("en",{minimumFractionDigits:APP_DECIMALS,maximumFractionDigits:APP_DECIMALS});
  const dateStr=new Date().toLocaleDateString("en-NG",{day:"2-digit",month:"short",year:"numeric"});
  const statusColor=m.status==="active"?"#3B6D11":m.status==="completed"?"#185FA5":"#854F0B";
  const vatRate=m.vatRate||settings?.taxRate||7.5;
  const scheduleRows=getMpoScheduleRows(m).filter((row:any)=>row.spots>0||row.rate>0||row.month);
  const totals=calcMpoTotals(scheduleRows,vatRate);
  const periodStart=scheduleRows.map((row:any)=>row.start).filter(Boolean).sort()[0]||m.start||"—";
  const periodEnd=scheduleRows.map((row:any)=>row.end).filter(Boolean).sort().slice(-1)[0]||m.end||"—";
  const scheduleRowsHtml=scheduleRows.map((row:any,index:number)=>{
    const t=calcMpoRowTotals(row,vatRate);
    const month=row.month?new Date(row.month+"-01T12:00:00").toLocaleDateString("en-NG",{month:"short",year:"numeric"}):"—";
    return `<tr><td>${index+1}</td><td>${month}</td><td style="text-align:center">${row.spots}</td><td style="text-align:right">${fa(row.rate)}</td><td style="text-align:center">${row.materialDuration}s</td><td style="text-align:right;font-weight:600">${fa(t.net)}</td></tr>`;
  }).join("");
  m={...m,spots:totals.spots,start:periodStart,end:periodEnd,materialDuration:scheduleRows.length>1?`${scheduleRows.length} schedules`:m.materialDuration,rate:scheduleRows.length>1&&totals.spots>0?totals.gross/totals.spots:m.rate};
  const gross=totals.gross,disc=0,ac=0,net=totals.net,vat=totals.vat,total=totals.total;
  const discAmt=0,acAmt=0;
  const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>MPO ${m.id}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#222;background:#fff;padding:32px}
  .hdr{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px}
  .brand{font-size:20px;font-weight:800;color:#1a2d5a;letter-spacing:-.5px}
  h1{font-size:22px;font-weight:800;color:#534AB7;text-align:right}
  .sub{font-size:10px;color:#aaa;margin-top:2px}
  .badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:10px;font-weight:700;text-transform:uppercase;background:${statusColor}22;color:${statusColor};letter-spacing:.5px}
  hr{border:none;border-top:2px solid #534AB7;margin:14px 0}
  .meta{display:grid;grid-template-columns:1fr 1fr;gap:8px 32px;margin-bottom:18px}
  .meta-row{display:flex;flex-direction:column;gap:2px}
  .meta-label{font-size:9px;text-transform:uppercase;letter-spacing:.5px;color:#999;font-weight:600}
  .meta-val{font-size:13px;font-weight:600;color:#222}
  table{width:100%;border-collapse:collapse;margin-bottom:16px}
  th{background:#534AB7;color:#fff;padding:8px 10px;text-align:left;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.4px}
  td{padding:8px 10px;border-bottom:1px solid #eee;font-size:12px}
  .total-section{margin-top:8px;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden}
  .total-row{display:flex;justify-content:space-between;padding:7px 14px;font-size:12px;border-bottom:1px solid #f0f0f0}
  .total-row:last-child{border-bottom:none}
  .total-payable{background:#534AB722;font-weight:800;font-size:14px;color:#534AB7}
  .neg{color:#A32D2D}
  .footer{margin-top:24px;font-size:9px;color:#bbb;text-align:center;border-top:1px solid #eee;padding-top:10px}
  @media print{body{padding:16px}}
</style></head><body>
<div class="hdr">
  <div></div>
  <div style="text-align:right"><h1>MEDIA PLACEMENT ORDER</h1><p class="sub"><b>${m.id}</b> &nbsp;·&nbsp; ${dateStr}</p><div class="badge" style="margin-top:6px">${m.status||"pending"}</div></div>
</div>
<hr/>
<div class="meta">
  <div class="meta-row"><span class="meta-label">Agency</span><span class="meta-val">${m.agency||"—"}</span></div>
  <div class="meta-row"><span class="meta-label">Brand / Client</span><span class="meta-val">${m.client||"—"}</span></div>
  <div class="meta-row"><span class="meta-label">Vendor / Station</span><span class="meta-val">${m.vendor||"—"}</span></div>
  <div class="meta-row"><span class="meta-label">Campaign</span><span class="meta-val">${m.campaign||"—"}</span></div>
  <div class="meta-row"><span class="meta-label">Period</span><span class="meta-val">${m.start||"—"} → ${m.end||"—"}</span></div>
  <div class="meta-row"><span class="meta-label">Schedules</span><span class="meta-val">${scheduleRows.length}</span></div>
  <div class="meta-row"><span class="meta-label">No. of Spots</span><span class="meta-val">${m.spots||0}</span></div>
  <div class="meta-row"><span class="meta-label">Rate per Spot</span><span class="meta-val">${fa(m.rate||0)}</span></div>
</div>
<hr/>
<table>
  <thead><tr><th>#</th><th>Campaign Month</th><th style="text-align:center">Spots</th><th style="text-align:right">Rate</th><th style="text-align:center">Duration</th><th style="text-align:right">Net Value</th></tr></thead>
  <tbody>${scheduleRowsHtml}</tbody>
</table>
<div class="total-section">
  <div class="total-row"><span>Gross (${m.spots||0} spots × ${fa(m.rate||0)})</span><span>${fa(gross)}</span></div>
  ${disc>0?`<div class="total-row"><span class="neg">Volume Discount (${disc}%)</span><span class="neg">− ${fa(discAmt)}</span></div>`:""}
  ${ac>0?`<div class="total-row"><span class="neg">Agency Commission (${ac}%)</span><span class="neg">− ${fa(acAmt)}</span></div>`:""}
  <div class="total-row" style="font-weight:700;border-top:1px solid #ddd"><span>Net</span><span>${fa(net)}</span></div>
  <div class="total-row"><span>VAT (${vatRate}%)</span><span>+ ${fa(vat)}</span></div>
  <div class="total-row total-payable"><span>TOTAL PAYABLE</span><span>${fa(total)}</span></div>
</div>
<div class="footer">Generated ${dateStr}</div>
</body></html>`;
  const w=window.open("","_blank","width=780,height=900");w.document.write(html);w.document.close();w.onload=()=>w.print();
}

const EMPO={agency:"",client:"",vendor:"",campaign:"",month:"",start:"",end:"",status:"pending",currency:"NGN",docs:[],spots:"",rate:"",discount:"",agencyCommission:"",materialDuration:"30",extraScheduleRows:[]};
const MPOPage = React.memo(function MPOPage({mpos,setMpos,ros,setRos,clients,toast,user,addAudit,settings,comments,onAddComment,focusItem,onFocusConsumed}){
  const [docType,setDocType]=useState("ro"); // "ro" | "mpo"
  const [createMenu,setCreateMenu]=useState(false);
  const menuRef=useRef(null);
  const canEdit=user.permissions.includes("mpo");
  const dCcy=settings.defaultCurrency||"NGN";

  const draftsMenuRef=useRef(null);
  const [draftsMenuOpen,setDraftsMenuOpen]=useState(false);
  // Close dropdowns when clicking outside
  useEffect(()=>{
    const h=e=>{
      if(menuRef.current&&!(menuRef.current as any).contains(e.target))setCreateMenu(false);
      if(draftsMenuRef.current&&!(draftsMenuRef.current as any).contains(e.target))setDraftsMenuOpen(false);
    };
    document.addEventListener("mousedown",h);return()=>document.removeEventListener("mousedown",h);
  },[]);

  // ── MPO state ──────────────────────────────────────────────────────────────
  const [tab,setTab]=useState("all");const [search,setSearch]=useState("");
  const [mpoAgencyFilter,setMpoAgencyFilter]=useState("");
  const [mpoMonthFilters,setMpoMonthFilters]=useState<Set<string>>(new Set());const [mpoMonthPickerOpen,setMpoMonthPickerOpen]=useState(false);
  const [showF,setShowF]=useState(false);const [eid,setEid]=useState(null);
  const [form,setForm]=useState(EMPO);const [errs,setErrs]=useState({});
  const [selected,setSelected]=useState(new Set());const [bulkStatus,setBulkStatus]=useState("");
  const [mpoRangeTo,setMpoRangeTo]=useState("");
  const [docsFor,setDocsFor]=useState(null);
  const [commentsFor,setCommentsFor]=useState(null);
  // ── Draft queues ──────────────────────────────────────────────────────────
  const [roDrafts,setRoDrafts]=useState<any[]>(()=>getDrafts(RO_DRAFTS_KEY));
  const [mpoDrafts,setMpoDrafts]=useState<any[]>(()=>getDrafts(MPO_DRAFTS_KEY));
  const currentMpoDraftId=useRef<string|null>(null);
  const [mpoDraftSavedAt,setMpoDraftSavedAt]=useState<Date|null>(null);
  const [roDraftToLoad,setRoDraftToLoad]=useState<any>(null);
  // Refresh MPO draft list when MPO modal closes
  useEffect(()=>{if(!showF)setMpoDrafts(getDrafts(MPO_DRAFTS_KEY));},[showF]);
  // MPO auto-save
  useEffect(()=>{
    if(!showF||eid)return;
    if(!form.client&&!form.vendor&&!form.campaign&&!form.amount)return;
    if(!currentMpoDraftId.current)currentMpoDraftId.current=`mpod_${Date.now()}`;
    upsertDraft(MPO_DRAFTS_KEY,{id:currentMpoDraftId.current,form,savedAt:new Date().toISOString(),label:draftLabel(form)});
    setMpoDraftSavedAt(new Date());
  },[form,showF,eid]);
  const mpoAgencies=[...new Set((mpos||[]).map(m=>m.agency).filter(Boolean))].sort();
  const mpoMonths=[...new Set((mpos||[]).map(m=>m.start?.slice(0,7)).filter(Boolean))].sort().reverse();
  const filtered=mpos.filter(m=>{
    if(tab==="active"&&m.status!=="active")return false;
    if(tab==="pending"&&m.status!=="pending")return false;
    if(tab==="completed"&&m.status!=="completed")return false;
    if(mpoAgencyFilter&&m.agency!==mpoAgencyFilter)return false;
    if(mpoMonthFilters.size>0&&!mpoMonthFilters.has((m.start||"").slice(0,7)))return false;
    if(search&&!`${m.id}${m.client}${m.campaign}${m.vendor}${m.agency}`.toLowerCase().includes(search.toLowerCase()))return false;
    return true;
  });
  const val=()=>{const e={};if(!form.client.trim())e.client="Required";if(!form.vendor.trim())e.vendor="Required";if(!form.campaign.trim())e.campaign="Required";if(!form.spots||Number(form.spots)<=0)e.spots="Required";if(!form.rate||Number(form.rate)<=0)e.rate="Required";if(!form.month)e.month="Required";(form.extraScheduleRows||[]).forEach((row:any)=>{const hasAny=!!row.month||!!row.spots||!!row.rate||!!row.discount||!!row.agencyCommission||!!row.materialDuration;if(!hasAny)return;const key=`extra_${row.id}`;if(!row.spots||Number(row.spots)<=0)e[`${key}_spots`]="Required";if(!row.rate||Number(row.rate)<=0)e[`${key}_rate`]="Required";if(!row.month)e[`${key}_month`]="Required";});setErrs(e);return!Object.keys(e).length;};
  const openNew=()=>{
    if(!canEdit)return;
    currentMpoDraftId.current=null;setMpoDraftSavedAt(null);
    setForm({...EMPO,currency:dCcy});setEid(null);setErrs({});setShowF(true);
  };
  const openEdit=m=>{if(!canEdit)return;setForm({agency:m.agency||"",client:m.client,vendor:m.vendor,campaign:m.campaign,month:m.start?.slice(0,7)||"",start:m.start,end:m.end,status:m.status,currency:m.currency||"NGN",docs:m.docs||[],spots:String(m.spots||""),rate:String(m.rate||""),discount:String(m.discount||""),agencyCommission:String(m.agencyCommission||""),materialDuration:String(m.materialDuration||"30"),extraScheduleRows:(m.extraScheduleRows||[]).map((row:any,index:number)=>({...normalizeMpoScheduleRow(row,m,`extra-${index+1}`),spots:String(row.spots||""),rate:String(row.rate||""),discount:String(row.discount||""),agencyCommission:String(row.agencyCommission||""),materialDuration:String(row.materialDuration||m.materialDuration||"30")}))});setEid(m.id);setErrs({});setShowF(true);};
  const save=()=>{
    if(!val())return;
    if(currentMpoDraftId.current){removeDraft(MPO_DRAFTS_KEY,currentMpoDraftId.current);currentMpoDraftId.current=null;}
    setMpoDraftSavedAt(null);
    const vr=Number(settings?.taxRate||7.5);
    const primary=normalizeMpoScheduleRow({id:"primary",spots:form.spots,rate:form.rate,discount:form.discount,agencyCommission:form.agencyCommission,materialDuration:form.materialDuration,month:form.month,start:form.start,end:form.end},form,"primary");
    const extraScheduleRows=(form.extraScheduleRows||[]).map((row:any,index:number)=>normalizeMpoScheduleRow(row,primary,`extra-${index+1}`)).filter((row:any)=>row.spots>0||row.rate>0||row.month);
    const totals=calcMpoTotals([primary,...extraScheduleRows],vr);
    const extra={spots:primary.spots,rate:primary.rate,discount:primary.discount,agencyCommission:primary.agencyCommission,gross:totals.gross,net:totals.net,vat:totals.vat,total:totals.total,amount:totals.net,vatRate:vr,materialDuration:primary.materialDuration,extraScheduleRows};
    if(eid){setMpos(p=>p.map(m=>m.id===eid?{...m,...form,...extra}:m));toast("MPO updated");addAudit("updated","MPO",eid,`Updated ${eid}`,"update");}
    else{const newId=nextId(mpos,"MPO");setMpos(p=>[...p,{id:newId,...form,...extra,exec:"pending",channel:"TV",docs:[]}]);toast("MPO created");addAudit("created","MPO",newId,`Created ${newId} for ${form.client}`,"create");}
    setShowF(false);
  };
  const del=id=>{if(!canEdit||!confirm("Delete?"))return;setMpos(p=>p.filter(m=>m.id!==id));addAudit("deleted","MPO",id,`Deleted ${id}`,"delete");toast("Deleted","error");};
  const changeMpoStatus=(id,status)=>{
    if(!canEdit)return;
    const item=(mpos||[]).find(m=>m.id===id);
    if(!item||item.status===status)return;
    setMpos(p=>p.map(m=>m.id===id?{...m,status}:m));
    addAudit("updated","MPO",id,`Changed ${id} status to ${status}`,"update");
    toast(`MPO ${shortId(id)} status changed to ${status}`);
  };
  const toggleSel=id=>setSelected(s=>{const n=new Set(s);n.has(id)?n.delete(id):n.add(id);return n;});
  const toggleAll=()=>setSelected(s=>s.size===filtered.length?new Set():new Set(filtered.map(m=>m.id)));
  const applyBulk=()=>{if(!bulkStatus||!selected.size)return;setMpos(p=>p.map(m=>selected.has(m.id)?{...m,status:bulkStatus}:m));toast(`${selected.size} MPOs → ${bulkStatus}`);setSelected(new Set());setBulkStatus("");};
  const bulkExport=()=>{const rows=[["ID","Client","Vendor","Campaign","Amount","Currency","Status"],...mpos.filter(m=>selected.has(m.id)).map(m=>[m.id,m.client,m.vendor,m.campaign,m.amount,m.currency||"NGN",m.status])];const csv=rows.map(r=>r.map(c=>`"${c}"`).join(",")).join("\n");const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);a.download="mpo_export.csv";a.click();toast(`Exported ${selected.size}`,"info");};
  const updateMpoDocs=(id,docs)=>setMpos(p=>p.map(m=>m.id===id?{...m,docs}:m));
  const mpoForDocs=docsFor?mpos.find(m=>m.id===docsFor):null;
  const addMpoScheduleRow=()=>setForm(f=>({...f,extraScheduleRows:[...(f.extraScheduleRows||[]),{id:`mpo-sch-${Date.now()}`,spots:"",rate:f.rate||"",discount:f.discount||"",agencyCommission:f.agencyCommission||"",materialDuration:f.materialDuration||"30",month:f.month||"",start:f.start||"",end:f.end||""}]}));
  const removeMpoScheduleRow=(id:string)=>setForm(f=>({...f,extraScheduleRows:(f.extraScheduleRows||[]).filter((row:any)=>row.id!==id)}));
  const updateMpoScheduleRow=(id:string,field:string,value:any)=>setForm(f=>({...f,extraScheduleRows:(f.extraScheduleRows||[]).map((row:any)=>{
    if(row.id!==id)return row;
    if(field==="month"){const bounds=getMonthBounds(value);return {...row,month:value,start:bounds.start,end:bounds.end};}
    return {...row,[field]:value};
  })}));

  // ── RO state ───────────────────────────────────────────────────────────────
  const [roSearch,setRoSearch]=useState("");
  const [roStatusTab,setRoStatusTab]=useState("all");
  const [roClientFilter,setRoClientFilter]=useState("");
  const [roChannelFilter,setRoChannelFilter]=useState("");
  const [roMonthFilters,setRoMonthFilters]=useState<Set<string>>(new Set());const [roMonthPickerOpen,setRoMonthPickerOpen]=useState(false);
  const [roSelected,setRoSelected]=useState<Set<string>>(new Set());
  const [roBulkStatus,setRoBulkStatus]=useState("");
  const [showRoForm,setShowRoForm]=useState(false);
  const [editRoId,setEditRoId]=useState(null);
  const [selRo,setSelRo]=useState(null);
  // Refresh RO draft list when RO modal closes (declared after showRoForm to avoid TDZ)
  useEffect(()=>{if(!showRoForm)setRoDrafts(getDrafts(RO_DRAFTS_KEY));},[showRoForm]);
  const roClients=[...new Set((ros||[]).map(r=>r.client).filter(Boolean))].sort();
  const roChannels=[...new Set((ros||[]).map(r=>r.channel).filter(Boolean))].sort();
  const roMonths=[...new Set((ros||[]).map(r=>r.campaignMonth).filter(Boolean))].sort().reverse();
  const filteredRos=(ros||[]).filter(r=>{
    if(roStatusTab!=="all"&&r.status!==roStatusTab)return false;
    if(roClientFilter&&r.client!==roClientFilter)return false;
    if(roChannelFilter&&r.channel!==roChannelFilter)return false;
    if(roMonthFilters.size>0&&!roMonthFilters.has(r.campaignMonth||""))return false;
    if(roSearch&&!`${r.client}${r.campaign}${r.vendor}`.toLowerCase().includes(roSearch.toLowerCase()))return false;
    return true;
  });
  const saveRo=form=>{
    if(editRoId){
      setRos(p=>p.map(r=>r.id===editRoId?{...r,...form}:r));
      addAudit("updated","RO",editRoId,`Updated ${editRoId}`,"update");
      toast("RO updated");
    }else{
      const prefix="RO-"+(form.client||"GEN").replace(/\s+/g,"").slice(0,3).toUpperCase();
      const existing=(ros||[]).filter(r=>r.id.startsWith(prefix));
      const seq=Math.max(0,...existing.map(r=>parseInt(r.id.split("-").pop()||"0")||0))+1;
      const newId=`${prefix}-${String(seq).padStart(3,"0")}`;
      setRos(p=>[...p,{id:newId,...form,docs:[]}]);
      addAudit("created","RO",newId,`Created ${newId} for ${form.client}`,"create");
      toast("RO created");
    }
    setShowRoForm(false);setEditRoId(null);setRoDraftToLoad(null);
  };
  const deleteRo=id=>{
    if(!confirm("Delete this RO?"))return;
    setRos(p=>p.filter(r=>r.id!==id));
    addAudit("deleted","RO",id,`Deleted ${id}`,"delete");
    toast("RO deleted","error");setSelRo(null);
  };
  const changeRoStatus=(id,status)=>{
    if(!canEdit)return;
    const item=(ros||[]).find(r=>r.id===id);
    if(!item||item.status===status)return;
    setRos(p=>p.map(r=>r.id===id?{...r,status}:r));
    setSelRo(s=>s?.id===id?{...s,status}:s);
    addAudit("updated","RO",id,`Changed ${id} status to ${status}`,"update");
    toast(`RO ${id} status changed to ${status}`);
  };
  const toggleRoSel=(id:string)=>setRoSelected(s=>{const n=new Set(s);n.has(id)?n.delete(id):n.add(id);return n;});
  const toggleAllRos=()=>setRoSelected(s=>s.size===filteredRos.length&&filteredRos.length>0?new Set():new Set(filteredRos.map(r=>r.id)));
  const applyRoBulk=()=>{if(!roBulkStatus||!canEdit)return;setRos(p=>p.map(r=>roSelected.has(r.id)?{...r,status:roBulkStatus}:r));addAudit("updated","RO","bulk",`Bulk status → ${roBulkStatus} for ${roSelected.size} ROs`,"update");toast(`${roSelected.size} RO${roSelected.size!==1?"s":""} set to ${roBulkStatus}`);setRoBulkStatus("");setRoSelected(new Set());};
  const bulkExportRos=()=>{const rows=[["ID","Client","Vendor","Campaign","Channel","Month","Spots","Amt Payable","Status"],...filteredRos.filter(r=>roSelected.has(r.id)).map(r=>{const t=calcRoTotals(r,settings?.whtRate||0);return[r.id,r.client,r.vendor,r.campaign,r.channel,r.campaignMonth||r.start?.slice(0,7)||"",sumRoScheduleSpots(r),t.amountPayable.toFixed(2),r.status];})];const csv=rows.map(r=>r.map(c=>`"${c}"`).join(",")).join("\n");const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);a.download="ros-export.csv";a.click();toast("Exported","info");setRoSelected(new Set());};
  // ── Draft resume / delete (declared here so all state is already initialized) ──
  const resumeRoDraft=(draft:any)=>{setRoDraftToLoad(draft);setEditRoId(null);setShowRoForm(true);setDocType("ro");setDraftsMenuOpen(false);};
  const resumeMpoDraft=(draft:any)=>{currentMpoDraftId.current=draft.id;setForm({...EMPO,...draft.form});setEid(null);setErrs({});setShowF(true);setDraftsMenuOpen(false);};
  const deleteRoDraft=(id:string)=>{removeDraft(RO_DRAFTS_KEY,id);setRoDrafts(getDrafts(RO_DRAFTS_KEY));};
  const deleteMpoDraft=(id:string)=>{removeDraft(MPO_DRAFTS_KEY,id);setMpoDrafts(getDrafts(MPO_DRAFTS_KEY));};

  useEffect(()=>{
    if(!focusItem?.id)return;
    let consumed=false;
    if(focusItem.type==="ro"){
      const ro=(ros||[]).find(r=>r.id===focusItem.id);
      setDocType("ro");
      setRoStatusTab("all");setRoClientFilter("");setRoChannelFilter("");setRoMonthFilter("");setRoSearch("");
      if(ro){
        if(focusItem.action==="edit"&&canEdit){setEditRoId(ro.id);setShowRoForm(true);}
        else setSelRo(ro);
      }
      consumed=true;
    }
    if(focusItem.type==="new-mpo"){
      // Opened from a won CRM deal: start a new MPO prefilled with the deal's details.
      setDocType("mpo");
      if(canEdit){currentMpoDraftId.current=null;setMpoDraftSavedAt(null);setForm({...EMPO,currency:dCcy,...(focusItem.prefill||{})});setEid(null);setErrs({});setShowF(true);}
      else toast("Your role cannot create MPOs","error");
      consumed=true;
    }
    if(focusItem.type==="mpo"){
      const mpo=(mpos||[]).find(m=>m.id===focusItem.id);
      setDocType("mpo");
      setTab("all");setMpoAgencyFilter("");setMpoMonthFilter("");setSearch(focusItem.id);
      if(mpo&&canEdit)openEdit(mpo);
      consumed=true;
    }
    if(consumed)setTimeout(()=>onFocusConsumed?.(),0);
  },[focusItem?.ts,focusItem?.id,focusItem?.type,mpos.length,ros.length]);

  return(
    <div>
      {/* ── MPO modals ── */}
      {showF&&(()=>{
        const agencyList=(clients||[]).filter(c=>c.type==="Agency");
        const selAgency=agencyList.find(a=>a.name===form.agency);
        const brandList=selAgency?(selAgency.brands||[]).map((b:any)=>b.name):[...new Set((clients||[]).filter(c=>c.type==="Agency").flatMap(c=>(c.brands||[]).map((b:any)=>b.name)))].sort();
        const vendorList=(clients||[]).filter(c=>c.type==="Vendor").map(c=>c.name).sort();
        const vr=Number(settings?.taxRate||7.5);
        const previewRows=getMpoScheduleRows(form);
        const previewTotals=calcMpoTotals(previewRows,vr);
        const disc=0,ac=0,discAmt=previewTotals.discountAmount,agencyComAmt=previewTotals.agencyCommissionAmount,net=previewTotals.net,vat=previewTotals.vat,total=previewTotals.total;
        return(
        <Modal title={eid?"Edit MPO":"New MPO"} onClose={()=>setShowF(false)}>
          <div className="form-grid">
            <FF id="mpo-agency" label="Agency"><select id="mpo-agency" className="form-input" value={form.agency} onChange={e=>setForm(f=>({...f,agency:e.target.value,client:""}))}>
              <option value="">— Select Agency —</option>
              {agencyList.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
            </select></FF>
            <FF id="cl" label="Brand" required error={errs.client}>
              <input id="cl" className={`form-input ${errs.client?"error":""}`} value={form.client} onChange={e=>setForm(f=>({...f,client:e.target.value}))} list="cl-l" placeholder="Select or type brand"/>
              <datalist id="cl-l">{brandList.map((b:any)=><option key={b} value={b}/>)}</datalist>
            </FF>
          </div>
          <div className="form-grid">
            <FF id="vn" label="Vendor" required error={errs.vendor}><input id="vn" className={`form-input ${errs.vendor?"error":""}`} value={form.vendor} onChange={e=>setForm(f=>({...f,vendor:e.target.value}))} list="vn-l"/><datalist id="vn-l">{vendorList.map(v=><option key={v} value={v}/>)}</datalist></FF>
            <FF id="cp" label="Campaign" required error={errs.campaign}><input id="cp" className={`form-input ${errs.campaign?"error":""}`} value={form.campaign} onChange={e=>setForm(f=>({...f,campaign:e.target.value}))}/></FF>
          </div>
          <div className="form-grid">
            <FF id="mpo-spots" label="No. of Spots" required error={errs.spots}><input id="mpo-spots" className={`form-input ${errs.spots?"error":""}`} type="number" min="0" placeholder="0" value={form.spots} onChange={e=>setForm(f=>({...f,spots:e.target.value}))}/></FF>
            <FF id="mpo-rate" label={`Rate per spot (${form.currency||dCcy})`} required error={errs.rate}><input id="mpo-rate" className={`form-input ${errs.rate?"error":""}`} type="number" min="0" step="any" placeholder="0.00" value={form.rate} onChange={e=>setForm(f=>({...f,rate:e.target.value}))}/></FF>
          </div>
          <div className="form-grid">
            <FF id="mpo-disc" label="Volume Discount (%)"><input id="mpo-disc" className="form-input" type="number" min="0" max="100" placeholder="0" value={form.discount} onChange={e=>setForm(f=>({...f,discount:e.target.value}))}/></FF>
            <FF id="mpo-ac" label="Agency Commission (%)"><input id="mpo-ac" className="form-input" type="number" min="0" max="100" placeholder="0" value={form.agencyCommission} onChange={e=>setForm(f=>({...f,agencyCommission:e.target.value}))}/></FF>
          </div>
          <div className="form-grid">
            <FF id="mpo-dur" label="Material Duration (secs)">
              <div style={{display:"flex",alignItems:"center",gap:6}}>
                <input id="mpo-dur" className="form-input" type="number" min="1" placeholder="30" value={form.materialDuration} onChange={e=>setForm(f=>({...f,materialDuration:e.target.value}))} style={{flex:1}}/>
                <span style={{fontSize:12,color:"var(--text3)",whiteSpace:"nowrap"}}>secs</span>
              </div>
            </FF>
            <FF id="st" label="Status"><select id="st" className="form-input" value={form.status} onChange={e=>setForm(f=>({...f,status:e.target.value}))}><option value="pending">Pending</option><option value="active">Active</option><option value="completed">Completed</option></select></FF>
          </div>
          <div className="form-grid">
            <FF id="mpo-month" label="Campaign Month" required error={errs.month}>
              <input id="mpo-month" className={`form-input ${errs.month?"error":""}`} type="month" value={form.month} onChange={e=>{const {start,end}=getMonthBounds(e.target.value);setForm(f=>({...f,month:e.target.value,start,end}));setMpoRangeTo("");}}/>
            </FF>
            <FF id="mpo-month-to" label="Add months up to (optional)">
              <div style={{display:"flex",gap:6}}>
                <input id="mpo-month-to" className="form-input" type="month" value={mpoRangeTo} min={form.month||undefined} onChange={e=>setMpoRangeTo(e.target.value)} style={{flex:1}}/>
                <button type="button" className="btn btn-sm btn-primary" disabled={!form.month||!mpoRangeTo||mpoRangeTo<=form.month} onClick={()=>{
                  const [sy,sm]=form.month.split("-").map(Number);
                  const [ey,em]=mpoRangeTo.split("-").map(Number);
                  const newRows:any[]=[];let y=sy,m=sm+1;
                  while(y<ey||(y===ey&&m<=em)){
                    const mk=`${y}-${String(m).padStart(2,"0")}`;
                    const {start,end}=getMonthBounds(mk);
                    newRows.push({id:`mpo-sch-${Date.now()}-${y}${m}`,spots:form.spots||"",rate:form.rate||"",discount:form.discount||"",agencyCommission:form.agencyCommission||"",materialDuration:form.materialDuration||"30",month:mk,start,end});
                    m++;if(m>12){m=1;y++;}
                  }
                  setForm(f=>({...f,extraScheduleRows:[...(f.extraScheduleRows||[]),...newRows]}));
                  setMpoRangeTo("");
                }}>+ Add</button>
              </div>
            </FF>
          </div>
          <div style={{border:"1px solid var(--border-c)",borderRadius:10,padding:12,marginBottom:12,background:"var(--bg1)"}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,marginBottom:(form.extraScheduleRows||[]).length?10:0}}>
              <div>
                <div style={{fontSize:12,fontWeight:700,color:"var(--text)"}}>Additional schedules</div>
                <div style={{fontSize:10,color:"var(--text3)",marginTop:2}}>Each added schedule has its own spots, rate, discounts, duration and month.</div>
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={addMpoScheduleRow}>+ Add schedule</button>
            </div>
            {(form.extraScheduleRows||[]).map((row:any,index:number)=>{
              const key=`extra_${row.id}`;
              return(
                <div key={row.id} style={{borderTop:index===0?"1px solid var(--border-c)":"0",paddingTop:index===0?10:0,marginTop:index===0?0:10}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                    <span style={{fontSize:11,fontWeight:800,color:"var(--brand)",textTransform:"uppercase",letterSpacing:".04em"}}>Schedule {index+2}</span>
                    <button type="button" className="btn btn-sm btn-ghost" style={{color:"#A32D2D",padding:"2px 8px"}} onClick={()=>removeMpoScheduleRow(row.id)}>Remove</button>
                  </div>
                  <div className="form-grid">
                    <FF id={`${key}_spots`} label="No. of Spots" required error={errs[`${key}_spots`]}><input id={`${key}_spots`} className={`form-input ${errs[`${key}_spots`]?"error":""}`} type="number" min="0" value={row.spots||""} onChange={e=>updateMpoScheduleRow(row.id,"spots",e.target.value)}/></FF>
                    <FF id={`${key}_rate`} label={`Rate per spot (${form.currency||dCcy})`} required error={errs[`${key}_rate`]}><input id={`${key}_rate`} className={`form-input ${errs[`${key}_rate`]?"error":""}`} type="number" min="0" step="any" value={row.rate||""} onChange={e=>updateMpoScheduleRow(row.id,"rate",e.target.value)}/></FF>
                  </div>
                  <div className="form-grid">
                    <FF id={`${key}_discount`} label="Volume Discount (%)"><input id={`${key}_discount`} className="form-input" type="number" min="0" max="100" value={row.discount||""} onChange={e=>updateMpoScheduleRow(row.id,"discount",e.target.value)}/></FF>
                    <FF id={`${key}_agency`} label="Agency Commission (%)"><input id={`${key}_agency`} className="form-input" type="number" min="0" max="100" value={row.agencyCommission||""} onChange={e=>updateMpoScheduleRow(row.id,"agencyCommission",e.target.value)}/></FF>
                  </div>
                  <div className="form-grid">
                    <FF id={`${key}_duration`} label="Material Duration (secs)"><input id={`${key}_duration`} className="form-input" type="number" min="1" value={row.materialDuration||"30"} onChange={e=>updateMpoScheduleRow(row.id,"materialDuration",e.target.value)}/></FF>
                    <FF id={`${key}_month`} label="Campaign Month" required error={errs[`${key}_month`]}><input id={`${key}_month`} className={`form-input ${errs[`${key}_month`]?"error":""}`} type="month" value={row.month||""} onChange={e=>updateMpoScheduleRow(row.id,"month",e.target.value)}/></FF>
                  </div>
                </div>
              );
            })}
          </div>
          {previewTotals.gross>0&&(
            <div style={{background:"var(--bg3)",border:"1px solid var(--border-c)",borderRadius:10,padding:"12px 16px",marginBottom:12,display:"flex",flexDirection:"column",gap:6}}>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:13}}><span style={{color:"var(--text2)"}}>Gross ({previewTotals.spots} spots)</span><span>{fmt(previewTotals.gross)}</span></div>
              {discAmt>0&&<div style={{display:"flex",justifyContent:"space-between",fontSize:13,color:"#A32D2D"}}><span>Volume Discount ({disc}%)</span><span>−{fmt(discAmt)}</span></div>}
              {agencyComAmt>0&&<div style={{display:"flex",justifyContent:"space-between",fontSize:13,color:"#854F0B"}}><span>Agency Commission ({ac}%)</span><span>−{fmt(agencyComAmt)}</span></div>}
              <div style={{display:"flex",justifyContent:"space-between",fontSize:13,borderTop:"1px solid var(--border-c)",paddingTop:6}}><span style={{color:"var(--text2)"}}>Net</span><span style={{fontWeight:600}}>{fmt(net)}</span></div>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:13,color:"var(--text2)"}}><span>VAT ({vr}%)</span><span>+{fmt(vat)}</span></div>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:14,fontWeight:700,borderTop:"1px solid var(--border-c)",paddingTop:6}}><span>Total</span><span style={{color:"var(--brand)"}}>{fmtCcy(total,form.currency||dCcy,dCcy)}</span></div>
            </div>
          )}
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginTop:8}}>
            <div>{!eid&&mpoDraftSavedAt&&<span style={{fontSize:10,color:"var(--text3)"}}>Draft saved {mpoDraftSavedAt.toLocaleTimeString("en-NG",{hour:"2-digit",minute:"2-digit"})}</span>}</div>
            <div style={{display:"flex",gap:8}}><button className="btn" onClick={()=>setShowF(false)}>Cancel</button><button className="btn btn-primary" onClick={save}>{eid?"Save":"Create"}</button></div>
          </div>
        </Modal>
        );
      })()}
      {commentsFor&&(<Modal title="Discussion" onClose={()=>setCommentsFor(null)} wide>
        <CommentsPanel entityId={commentsFor} entityLabel={`MPO ${commentsFor} — ${mpos.find(m=>m.id===commentsFor)?.campaign||""}`} comments={comments} currentUser={user} onAddComment={onAddComment}/>
      </Modal>)}
      {docsFor&&mpoForDocs&&(<Modal title={`Documents — ${mpoForDocs.id}`} onClose={()=>setDocsFor(null)}>
        <DocPanel entityId={docsFor} entityDocs={mpoForDocs.docs||[]} onSave={docs=>updateMpoDocs(docsFor,docs)} canEdit={canEdit} workspaceId={user?.workspace_id} currentUser={user}/>
      </Modal>)}

      {/* ── RO modals ── */}
      {showRoForm&&(
        <Modal title={editRoId?"Edit RO":"New Release Order"} onClose={()=>{setShowRoForm(false);setEditRoId(null);}}>
          <ROForm
            initial={editRoId?(ros||[]).find(r=>r.id===editRoId):null}
            draftInitial={!editRoId?roDraftToLoad:null}
            mpos={mpos||[]} clients={clients||[]} user={user} settings={settings}
            onSave={saveRo}
            onClose={()=>{setShowRoForm(false);setEditRoId(null);setRoDraftToLoad(null);}}
          />
        </Modal>
      )}
      {selRo&&(
        <Modal title={`${selRo.id} — Release Order`} onClose={()=>setSelRo(null)}>
          <div style={{marginBottom:12,display:"flex",gap:8,flexWrap:"wrap"}}>
            <span style={{fontSize:11,padding:"3px 10px",borderRadius:20,fontWeight:700,background:RO_STATUS_BG[selRo.status]||"#f0f0f0",color:RO_STATUS_COLOR[selRo.status]||"#888",textTransform:"uppercase"}}>{selRo.status}</span>
            <span style={{fontSize:11,color:"var(--text3)"}}>{selRo.channel}</span>
          </div>
          {(()=>{const _t=calcRoTotals(selRo,(settings||{}).whtRate??5);const _days=countRoActiveScheduleDays(selRo);return[["Client",selRo.client],["Vendor",selRo.vendor],["Campaign",selRo.campaign],["MPO Ref",selRo.mpoId||"—"],["Period",`${selRo.start} → ${selRo.end}`],["Schedule Days (active)",_days],["Total Spots",sumRoScheduleSpots(selRo)],["Grand Total",fmt(_t.gross)+" "+(selRo.currency||"NGN")]];})().map(([k,v])=>(
            <div key={k} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:"1px solid var(--border-c)",fontSize:13}}><span style={{color:"var(--text2)"}}>{k}</span><span style={{fontWeight:500}}>{v}</span></div>
          ))}
          {(()=>{const rows=getRoVisibleScheduleRows(selRo);return(
            <div style={{marginTop:14,border:"1px solid var(--border-c)",borderRadius:10,overflow:"hidden"}}>
              <div style={{padding:"8px 10px",fontSize:10,fontWeight:800,color:"var(--text3)",textTransform:"uppercase",letterSpacing:".06em",background:"var(--bg3)"}}>Schedule Rows</div>
              {rows.length===0?(
                <div style={{padding:12,fontSize:12,color:"var(--text3)"}}>No active schedule rows recorded.</div>
              ):(
                <div style={{overflowX:"auto"}}>
                  <table style={{width:"100%",borderCollapse:"collapse",fontSize:11,minWidth:720}}>
                    <thead>
                      <tr style={{background:"var(--bg1)"}}>
                        {["Time Belt","Programme","Duration","Rate","Material","Spots","Daily Schedule"].map(h=><th key={h} style={{padding:"7px 8px",textAlign:"left",borderBottom:"1px solid var(--border-c)",fontSize:10,color:"var(--text3)",textTransform:"uppercase",letterSpacing:".04em"}}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>{rows.map((row:any,index:number)=>(
                      <tr key={row.id||index}>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)",fontWeight:600}}>{row.timeSlot||"—"}</td>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)"}}>{row.programme||"—"}</td>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)"}}>{displayRoMaterialDuration(row.materialDuration)}</td>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)",textAlign:"right",whiteSpace:"nowrap"}}>{(CURRENCIES[selRo.currency||"NGN"]?.symbol||"₦")+readRoNumber(row.rate,0).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)"}}>{row.materialTitle||"—"}</td>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)",textAlign:"center",fontWeight:700}}>{(row.schedule||[]).reduce((a:number,s:any)=>a+Number(s.spots||0),0)}</td>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)",color:"var(--text2)",whiteSpace:"normal",lineHeight:1.4}}>{formatRoDailySchedule(row)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </div>
          );})()}
          <div style={{display:"flex",gap:8,marginTop:16,flexWrap:"wrap"}}>
            <button className="btn btn-primary btn-sm" onClick={()=>printROCalendarLegacy(selRo,settings||{})}>↓ PDF</button>
            <button className="btn btn-sm btn-ghost" onClick={()=>exportROExcel(selRo,settings||{})}>↓ Excel</button>
            {canEdit&&<button className="btn btn-sm btn-edit" onClick={()=>{setSelRo(null);setEditRoId(selRo.id);setShowRoForm(true);}}>✎ Edit</button>}
            {canEdit&&<button className="btn btn-sm" style={{color:"#A32D2D",background:"transparent",border:"1px solid #A32D2D"}} onClick={()=>deleteRo(selRo.id)}>Delete</button>}
          </div>
        </Modal>
      )}

      {/* ── Page header: file-type selector + Create dropdown ── */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16,flexWrap:"wrap",gap:8}}>
        <div style={{display:"flex",gap:2,background:"var(--bg3)",borderRadius:8,padding:3}}>
          <button onClick={()=>setDocType("ro")} style={{padding:"6px 18px",borderRadius:6,border:"none",cursor:"pointer",fontWeight:600,fontSize:13,background:docType==="ro"?"var(--bg2)":"transparent",color:docType==="ro"?"#3B6D11":"var(--text3)",boxShadow:docType==="ro"?"0 1px 4px rgba(0,0,0,.08)":"none"}}>◉ RO</button>
          <button onClick={()=>setDocType("mpo")} style={{padding:"6px 18px",borderRadius:6,border:"none",cursor:"pointer",fontWeight:600,fontSize:13,background:docType==="mpo"?"var(--bg2)":"transparent",color:docType==="mpo"?"var(--brand)":"var(--text3)",boxShadow:docType==="mpo"?"0 1px 4px rgba(0,0,0,.08)":"none"}}>◈ MPO</button>
        </div>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
          {/* ── Drafts queue button ── */}
          {canEdit&&(roDrafts.length>0||mpoDrafts.length>0)&&(
            <div ref={draftsMenuRef} style={{position:"relative"}}>
              <button onClick={()=>setDraftsMenuOpen(v=>!v)} style={{display:"flex",alignItems:"center",gap:6,padding:"7px 12px",borderRadius:8,border:"1px solid #f59e0b",background:draftsMenuOpen?"#fef3c7":"#fffbeb",color:"#92400e",fontSize:12,fontWeight:600,cursor:"pointer",transition:"background .15s"}}>
                📝 Drafts <span style={{background:"#f59e0b",color:"#fff",borderRadius:10,padding:"1px 6px",fontSize:11,fontWeight:700}}>{roDrafts.length+mpoDrafts.length}</span>
              </button>
              {draftsMenuOpen&&(
                <div style={{position:"absolute",top:"calc(100% + 6px)",right:0,background:"var(--bg2)",border:"1px solid var(--border-c)",borderRadius:10,zIndex:300,minWidth:300,maxHeight:420,overflowY:"auto",boxShadow:"0 8px 24px rgba(0,0,0,.16)"}}>
                  {roDrafts.length>0&&(
                    <>
                      <div style={{padding:"8px 14px 4px",fontSize:10,fontWeight:800,color:"#3B6D11",textTransform:"uppercase",letterSpacing:".5px",borderBottom:"1px solid var(--border-c)"}}>◉ Release Orders</div>
                      {roDrafts.map(d=>(
                        <div key={d.id} style={{display:"flex",alignItems:"center",gap:8,padding:"9px 14px",borderBottom:"1px solid var(--border-c)"}}>
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{fontWeight:600,fontSize:13,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{d.label||"Untitled"}</div>
                            <div style={{fontSize:11,color:"var(--text3)"}}>Step {d.step||1}/3 · {timeAgo(d.savedAt)}</div>
                          </div>
                          <button className="btn btn-sm btn-primary" style={{flexShrink:0}} onClick={()=>resumeRoDraft(d)}>Resume</button>
                          <button style={{flexShrink:0,background:"transparent",border:"none",cursor:"pointer",color:"var(--text3)",fontSize:18,lineHeight:1,padding:"0 2px"}} title="Delete draft" onClick={()=>deleteRoDraft(d.id)}>×</button>
                        </div>
                      ))}
                    </>
                  )}
                  {mpoDrafts.length>0&&(
                    <>
                      <div style={{padding:"8px 14px 4px",fontSize:10,fontWeight:800,color:"var(--brand)",textTransform:"uppercase",letterSpacing:".5px",borderBottom:"1px solid var(--border-c)"}}>◈ MPOs</div>
                      {mpoDrafts.map(d=>(
                        <div key={d.id} style={{display:"flex",alignItems:"center",gap:8,padding:"9px 14px",borderBottom:"1px solid var(--border-c)"}}>
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{fontWeight:600,fontSize:13,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{d.label||"Untitled"}</div>
                            <div style={{fontSize:11,color:"var(--text3)"}}>{timeAgo(d.savedAt)}</div>
                          </div>
                          <button className="btn btn-sm btn-primary" style={{flexShrink:0}} onClick={()=>resumeMpoDraft(d)}>Resume</button>
                          <button style={{flexShrink:0,background:"transparent",border:"none",cursor:"pointer",color:"var(--text3)",fontSize:18,lineHeight:1,padding:"0 2px"}} title="Delete draft" onClick={()=>deleteMpoDraft(d.id)}>×</button>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          {/* ── Create dropdown ── */}
          {canEdit&&(
            <div ref={menuRef} style={{position:"relative"}}>
              <button className="btn btn-primary" style={{display:"flex",alignItems:"center",gap:6}} onClick={()=>setCreateMenu(v=>!v)}>
                + Create <span style={{fontSize:10,opacity:.8}}>▾</span>
              </button>
              {createMenu&&(
                <div style={{position:"absolute",top:"calc(100% + 6px)",right:0,background:"var(--bg2)",border:"1px solid var(--border-c)",borderRadius:10,overflow:"hidden",zIndex:300,minWidth:200,boxShadow:"0 8px 24px rgba(0,0,0,.14)"}}>
                  <button onClick={()=>{setCreateMenu(false);setRoDraftToLoad(null);setEditRoId(null);setShowRoForm(true);setDocType("ro");}} style={{display:"block",width:"100%",padding:"12px 16px",textAlign:"left",background:"transparent",border:"none",cursor:"pointer",fontSize:13,color:"var(--text)"}}>
                    <div style={{fontWeight:600}}><span style={{color:"#3B6D11",marginRight:8}}>◉</span>New RO</div>
                    <div style={{fontSize:11,color:"var(--text3)",marginTop:2,paddingLeft:22}}>Release Order to vendor</div>
                  </button>
                  <div style={{height:1,background:"var(--border-c)"}}/>
                  <button onClick={()=>{setCreateMenu(false);openNew();setDocType("mpo");}} style={{display:"block",width:"100%",padding:"12px 16px",textAlign:"left",background:"transparent",border:"none",cursor:"pointer",fontSize:13,color:"var(--text)"}}>
                    <div style={{fontWeight:600}}><span style={{color:"var(--brand)",marginRight:8}}>◈</span>New MPO</div>
                    <div style={{fontSize:11,color:"var(--text3)",marginTop:2,paddingLeft:22}}>Media Purchase Order</div>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>{/* end right-side flex */}
      </div>

      {/* ══ MPO section ══ */}
      {docType==="mpo"&&(
        <>
          <div className="stat-grid page-callout-grid" style={{gridTemplateColumns:"repeat(4,1fr)"}}>
            {[{l:"Total",v:filtered.length},{l:"Active",v:filtered.filter((m:any)=>m.status==="active").length},{l:"Pending",v:filtered.filter((m:any)=>m.status==="pending").length},{l:"Value",v:fmtK(filtered.reduce((a:number,m:any)=>a+convertAmt(m.amount,m.currency||"NGN",dCcy),0),CURRENCIES[dCcy]?.symbol||"₦")}].map(s=><div key={s.l} className="stat-card"><div className="stat-label">{s.l}</div><div className="stat-value">{s.v}</div></div>)}
          </div>
          <div className="card">
            <div className="card-header">
              <div className="tabs" style={{marginBottom:0}}>{["all","active","pending","completed"].map(t=><button key={t} className={`tab ${tab===t?"active":""}`} onClick={()=>setTab(t)}>{t}</button>)}</div>
              <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                <select className="form-input" style={{width:"auto",fontSize:12,padding:"4px 8px"}} value={mpoAgencyFilter} onChange={e=>setMpoAgencyFilter(e.target.value)}>
                  <option value="">All Agencies</option>
                  {mpoAgencies.map(a=><option key={a} value={a}>{a}</option>)}
                </select>
                {mpoMonthPickerOpen&&<div style={{position:"fixed",inset:0,zIndex:199}} onClick={()=>setMpoMonthPickerOpen(false)}/>}
                <div style={{position:"relative",zIndex:mpoMonthPickerOpen?200:1}}>
                  <button className="form-input" style={{width:"auto",fontSize:12,padding:"4px 8px",cursor:"pointer",display:"flex",alignItems:"center",gap:4,background:mpoMonthFilters.size>0?"var(--brand-light)":"",border:mpoMonthFilters.size>0?"1px solid var(--brand)":""}} onClick={()=>setMpoMonthPickerOpen(v=>!v)}>
                    {mpoMonthFilters.size===0?"All Months":`${mpoMonthFilters.size} month${mpoMonthFilters.size!==1?"s":""} ✓`}<span style={{fontSize:9,marginLeft:2}}>▾</span>
                  </button>
                  {mpoMonthPickerOpen&&(
                    <div style={{position:"absolute",top:"calc(100% + 4px)",left:0,zIndex:200,background:"var(--bg2,#1e2033)",border:"1px solid var(--border)",borderRadius:8,padding:8,minWidth:220,boxShadow:"0 4px 20px rgba(0,0,0,.5)"}}>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:4}}>
                        {mpoMonths.map(m=>{const sel=mpoMonthFilters.has(m);return(
                          <button key={m} style={{padding:"4px 6px",fontSize:11,borderRadius:6,border:`1px solid ${sel?"var(--brand)":"var(--border)"}`,background:sel?"var(--brand)":"transparent",color:sel?"#fff":"var(--text2)",cursor:"pointer"}}
                            onClick={e=>{e.stopPropagation();const n=new Set(mpoMonthFilters);sel?n.delete(m):n.add(m);setMpoMonthFilters(n);}}>
                            {new Date(m+"-01T12:00:00").toLocaleDateString("en-NG",{month:"short",year:"2-digit"})}
                          </button>
                        );})}
                      </div>
                      {mpoMonthFilters.size>0&&<button style={{marginTop:6,width:"100%",fontSize:11,color:"var(--text3)",background:"none",border:"none",cursor:"pointer",textAlign:"left"}} onClick={e=>{e.stopPropagation();setMpoMonthFilters(new Set());}}>✕ Clear months</button>}
                    </div>
                  )}
                </div>
                {(mpoAgencyFilter||mpoMonthFilters.size>0)&&<button className="btn btn-sm btn-ghost" style={{fontSize:11}} onClick={()=>{setMpoAgencyFilter("");setMpoMonthFilters(new Set());setMpoMonthPickerOpen(false);}}>✕ Clear all</button>}
                <div className="search-bar"><span style={{color:"var(--text3)"}}>⌕</span><input placeholder="Search…" value={search} onChange={e=>setSearch(e.target.value)}/></div>
              </div>
            </div>
            <div className="table-wrap sticky-table-wrap"><table>
              <thead><tr><th><input type="checkbox" checked={selected.size===filtered.length&&filtered.length>0} onChange={toggleAll}/></th><th>ID</th><th>Agency</th><th>Brand</th><th>Campaign</th><th>Spots</th><th>Dur.</th><th>Value</th><th>Month</th><th>Status</th><th>Exec</th><th></th></tr></thead>
              <tbody>{filtered.length===0?<tr className="empty-row"><td colSpan={12}>No MPOs found</td></tr>
              :filtered.map(m=>(
                <tr key={m.id} style={{background:selected.has(m.id)?"var(--brand-light)":""}}>
                  <td><input type="checkbox" checked={selected.has(m.id)} onChange={()=>toggleSel(m.id)}/></td>
                  <td style={{fontFamily:"monospace",fontSize:12,fontWeight:500}}>{shortId(m.id)}</td>
                  <td style={{fontSize:12,color:"var(--text2)"}}>{m.agency||"—"}</td>
                  <td>{m.client}</td><td>{m.campaign}</td>
                  <td style={{fontWeight:500,textAlign:"center"}}>{calcMpoTotals(getMpoScheduleRows(m),m.vatRate||settings?.taxRate||0).spots||"—"}</td>
                  <td style={{textAlign:"center",color:"var(--text3)",fontSize:11}}>{mpoScheduleLabel(m)}</td>
                  <td style={{fontWeight:500}}>{fmtCcy(m.amount,m.currency||"NGN",dCcy)}</td>
                  <td style={{fontSize:11,color:"var(--text3)"}}>{campaignMonth(m.start)}</td>
                  <td>{canEdit
                    ?<QuickStatusSelect value={m.status} options={MPO_STATUS_OPTIONS} colorMap={MPO_STATUS_COLOR} bgMap={MPO_STATUS_BG} label={`Change MPO ${m.id} status`} onChange={status=>changeMpoStatus(m.id,status)}/>
                    :<SBadge s={m.status}/>}
                  </td><td><SBadge s={m.exec}/></td>
                  <td><div className="action-row">
                    <button className="btn btn-sm" style={{padding:"2px 8px",fontSize:11}} onClick={()=>printMPO(m,settings||{})}>PDF</button>
                    <button className="btn btn-sm btn-ghost" title={`Comments (${(comments[m.id]||[]).length})`} onClick={()=>setCommentsFor(m.id)}>💬{(comments[m.id]||[]).length>0&&<span className="collab-badge">{(comments[m.id]||[]).length}</span>}</button>
                    <button className="btn btn-sm btn-ghost" title={`Docs (${(m.docs||[]).length})`} onClick={()=>setDocsFor(m.id)}>📎{(m.docs||[]).length>0&&<span style={{fontSize:9,marginLeft:1}}>{(m.docs||[]).length}</span>}</button>
                    {canEdit&&<><button className="btn btn-sm btn-edit" title="Edit MPO" aria-label={`Edit MPO ${m.id}`} onClick={()=>openEdit(m)}>✎ Edit</button><button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={()=>del(m.id)}>✕</button></>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table></div>
          </div>
          {selected.size>0&&(<div className="bulk-bar"><span className="bulk-count">{selected.size}</span><span>selected</span><select className="form-input" style={{width:"auto",padding:"3px 8px",fontSize:12,background:"#333",color:"#fff",border:"0.5px solid #555"}} value={bulkStatus} onChange={e=>setBulkStatus(e.target.value)}><option value="">Set status…</option><option value="active">Active</option><option value="pending">Pending</option><option value="completed">Completed</option></select><button className="btn btn-sm btn-primary" onClick={applyBulk} disabled={!bulkStatus}>Apply</button><button className="btn btn-sm" style={{background:"#333",color:"#aaa",border:"0.5px solid #555"}} onClick={bulkExport}>Export</button><button className="btn btn-sm" style={{background:"#5a1a1a",color:"#f88",border:"0.5px solid #7a2a2a"}} onClick={()=>{if(!canEdit||!confirm(`Delete ${selected.size} MPO${selected.size!==1?"s":""}? This cannot be undone.`))return;selected.forEach((id:any)=>{setMpos(p=>p.filter(m=>m.id!==id));addAudit("deleted","MPO",id,`Bulk deleted ${id}`,"delete");});toast(`Deleted ${selected.size} MPO${selected.size!==1?"s":""}`, "error");setSelected(new Set());}}>Delete</button><button className="btn btn-sm btn-ghost" style={{color:"#aaa",marginLeft:"auto"}} onClick={()=>setSelected(new Set())}>✕</button></div>)}
        </>
      )}

      {/* ══ RO section ══ */}
      {docType==="ro"&&(
        <>
          <div className="stat-grid page-callout-grid" style={{gridTemplateColumns:"repeat(4,1fr)"}}>
            {[
              {l:"Total ROs",v:filteredRos.length},
              {l:"Confirmed",v:filteredRos.filter((r:any)=>r.status==="confirmed").length},
              {l:"Sent",v:filteredRos.filter((r:any)=>r.status==="sent").length},
              {l:"Total Value",v:fmtK(filteredRos.reduce((a:number,r:any)=>a+convertAmt(calcRoTotals(r,Number(settings?.whtRate??5)).amountPayable,r.currency||"NGN",dCcy),0),CURRENCIES[dCcy]?.symbol||"₦")},
            ].map(s=><div key={s.l} className="stat-card"><div className="stat-label">{s.l}</div><div className="stat-value">{s.v}</div></div>)}
          </div>
          <div className="card">
            <div className="card-header" style={{flexWrap:"wrap",gap:8}}>
              <div className="tabs" style={{marginBottom:0}}>{["all","draft","sent","confirmed","executed"].map(t=><button key={t} className={`tab ${roStatusTab===t?"active":""}`} onClick={()=>setRoStatusTab(t)}>{t}</button>)}</div>
              <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                <select className="form-input" style={{width:"auto",fontSize:12,padding:"4px 8px"}} value={roClientFilter} onChange={e=>setRoClientFilter(e.target.value)}>
                  <option value="">All Clients</option>
                  {roClients.map(c=><option key={c} value={c}>{c}</option>)}
                </select>
                <select className="form-input" style={{width:"auto",fontSize:12,padding:"4px 8px"}} value={roChannelFilter} onChange={e=>setRoChannelFilter(e.target.value)}>
                  <option value="">All Channels</option>
                  {roChannels.map(c=><option key={c} value={c}>{c}</option>)}
                </select>
                {roMonthPickerOpen&&<div style={{position:"fixed",inset:0,zIndex:199}} onClick={()=>setRoMonthPickerOpen(false)}/>}
                <div style={{position:"relative",zIndex:roMonthPickerOpen?200:1}}>
                  <button className="form-input" style={{width:"auto",fontSize:12,padding:"4px 8px",cursor:"pointer",display:"flex",alignItems:"center",gap:4,background:roMonthFilters.size>0?"var(--brand-light)":"",border:roMonthFilters.size>0?"1px solid var(--brand)":""}} onClick={()=>setRoMonthPickerOpen(v=>!v)}>
                    {roMonthFilters.size===0?"All Months":`${roMonthFilters.size} month${roMonthFilters.size!==1?"s":""} ✓`}<span style={{fontSize:9,marginLeft:2}}>▾</span>
                  </button>
                  {roMonthPickerOpen&&(
                    <div style={{position:"absolute",top:"calc(100% + 4px)",left:0,zIndex:200,background:"var(--bg2,#1e2033)",border:"1px solid var(--border)",borderRadius:8,padding:8,minWidth:220,boxShadow:"0 4px 20px rgba(0,0,0,.5)"}}>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:4}}>
                        {roMonths.map(m=>{const sel=roMonthFilters.has(m);return(
                          <button key={m} style={{padding:"4px 6px",fontSize:11,borderRadius:6,border:`1px solid ${sel?"var(--brand)":"var(--border)"}`,background:sel?"var(--brand)":"transparent",color:sel?"#fff":"var(--text2)",cursor:"pointer"}}
                            onClick={e=>{e.stopPropagation();const n=new Set(roMonthFilters);sel?n.delete(m):n.add(m);setRoMonthFilters(n);}}>
                            {new Date(m+"-01T12:00:00").toLocaleDateString("en-NG",{month:"short",year:"2-digit"})}
                          </button>
                        );})}
                      </div>
                      {roMonthFilters.size>0&&<button style={{marginTop:6,width:"100%",fontSize:11,color:"var(--text3)",background:"none",border:"none",cursor:"pointer",textAlign:"left"}} onClick={e=>{e.stopPropagation();setRoMonthFilters(new Set());}}>✕ Clear months</button>}
                    </div>
                  )}
                </div>
                {(roClientFilter||roChannelFilter||roMonthFilters.size>0)&&<button className="btn btn-sm btn-ghost" style={{fontSize:11}} onClick={()=>{setRoClientFilter("");setRoChannelFilter("");setRoMonthFilters(new Set());setRoMonthPickerOpen(false);}}>✕ Clear all</button>}
                <div className="search-bar"><span style={{color:"var(--text3)"}}>⌕</span><input placeholder="Search…" value={roSearch} onChange={e=>setRoSearch(e.target.value)}/></div>
              </div>
            </div>
            {filteredRos.length===0
              ?<div style={{textAlign:"center",padding:48,color:"var(--text3)"}}>No Release Orders yet — use + Create → RO to get started.</div>
              :<div className="table-wrap sticky-table-wrap"><table>
                <thead><tr><th><input type="checkbox" checked={roSelected.size===filteredRos.length&&filteredRos.length>0} onChange={toggleAllRos}/></th><th>ID</th><th>Client</th><th>Vendor</th><th>Campaign</th><th>Channel</th><th>Month</th><th>Spots</th><th>Amt Payable</th><th>Status</th><th></th></tr></thead>
                <tbody>{filteredRos.map(r=>{
                  const roTotals=calcRoTotals(r,settings?.whtRate||0);
                  const sym=CURRENCIES[r.currency||"NGN"]?.symbol||"₦";
                  return(
                    <tr key={r.id} style={{cursor:"pointer",background:roSelected.has(r.id)?"var(--brand-light)":""}} onClick={()=>setSelRo(r)}>
                      <td onClick={e=>e.stopPropagation()}><input type="checkbox" checked={roSelected.has(r.id)} onChange={()=>toggleRoSel(r.id)}/></td>
                      <td style={{fontFamily:"monospace",fontSize:12,fontWeight:600,color:"var(--brand)"}}>{r.id}</td>
                      <td>{r.client}</td>
                      <td style={{color:"var(--text2)"}}>{r.vendor}</td>
                      <td>{r.campaign}</td>
                      <td><span className="rate-tag">{r.channel}</span></td>
                      <td style={{fontSize:11,color:"var(--text3)"}}>{campaignMonth(r.campaignMonth||r.start)}</td>
                      <td style={{textAlign:"center",color:"var(--text3)"}}>{sumRoScheduleSpots(r)}</td>
                      <td style={{fontWeight:600}}>{sym}{roTotals.amountPayable.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                      <td>{canEdit
                        ?<QuickStatusSelect value={r.status} options={RO_STATUS_OPTIONS} colorMap={RO_STATUS_COLOR} bgMap={RO_STATUS_BG} label={`Change RO ${r.id} status`} onChange={status=>changeRoStatus(r.id,status)}/>
                        :<span style={{fontSize:11,padding:"2px 8px",borderRadius:20,fontWeight:700,background:RO_STATUS_BG[r.status]||"#f0f0f0",color:RO_STATUS_COLOR[r.status]||"#888"}}>{r.status}</span>}
                      </td>
                      <td><div className="action-row" onClick={e=>e.stopPropagation()}>
                        <button className="btn btn-sm" style={{padding:"2px 8px",fontSize:11}} onClick={()=>printROCalendarLegacy(r,settings||{})}>PDF</button>
                        <button className="btn btn-sm btn-ghost" style={{padding:"2px 8px",fontSize:11}} onClick={()=>exportROExcel(r,settings||{})}>XLS</button>
                        {canEdit&&<><button className="btn btn-sm btn-edit" title="Edit RO" aria-label={`Edit RO ${r.id}`} onClick={()=>{setEditRoId(r.id);setShowRoForm(true);}}>✎ Edit</button><button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={()=>deleteRo(r.id)}>✕</button></>}
                      </div></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
            }
          </div>
          {roSelected.size>0&&(<div className="bulk-bar"><span className="bulk-count">{roSelected.size}</span><span>selected</span><select className="form-input" style={{width:"auto",padding:"3px 8px",fontSize:12,background:"#333",color:"#fff",border:"0.5px solid #555"}} value={roBulkStatus} onChange={e=>setRoBulkStatus(e.target.value)}><option value="">Set status…</option>{RO_STATUS_OPTIONS.map((o:string)=><option key={o} value={o}>{o}</option>)}</select><button className="btn btn-sm btn-primary" onClick={applyRoBulk} disabled={!roBulkStatus}>Apply</button><button className="btn btn-sm" style={{background:"#333",color:"#aaa",border:"0.5px solid #555"}} onClick={bulkExportRos}>Export CSV</button>{canEdit&&<button className="btn btn-sm" style={{background:"#5a1a1a",color:"#f88",border:"0.5px solid #7a2a2a"}} onClick={()=>{if(!confirm(`Delete ${roSelected.size} RO${roSelected.size!==1?"s":""}? This cannot be undone.`))return;setRos(p=>p.filter(r=>!roSelected.has(r.id)));addAudit("deleted","RO","bulk",`Bulk deleted ${roSelected.size} ROs`,"delete");toast(`Deleted ${roSelected.size} RO${roSelected.size!==1?"s":""}`, "error");setRoSelected(new Set());}}>Delete</button>}<button className="btn btn-sm btn-ghost" style={{color:"#aaa",marginLeft:"auto"}} onClick={()=>setRoSelected(new Set())}>✕</button></div>)}
        </>
      )}
    </div>
  );
});

/* ═══ AGENCY REGISTRATION FORM ═══ */
const EMPTY_BRAND={name:"",industry:"",contact:"",email:""};
const EMPTY_AGENCY={name:"",phone:"",email:"",address:"",regNumber:"",contactPerson:"",contactRole:"",website:"",industry:"Media",status:"active",brands:[]};

function AgencyForm({initial,onSave,onClose}){
  const [step,setStep]=useState(1);
  const [form,setForm]=useState(initial?{...EMPTY_AGENCY,...initial,brands:initial.brands||[]}:{...EMPTY_AGENCY});
  const [errs,setErrs]=useState({});
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));

  const addBrand=()=>setForm(f=>({...f,brands:[...f.brands,{...EMPTY_BRAND,id:`b${Date.now()}`}]}));
  const setBrand=(i,k,v)=>setForm(f=>{const b=[...f.brands];b[i]={...b[i],[k]:v};return{...f,brands:b};});
  const removeBrand=(i)=>setForm(f=>({...f,brands:f.brands.filter((_,j)=>j!==i)}));

  const validate=(s)=>{
    const e={};
    if(s===1){
      if(!form.name.trim())e.name="Required";
      if(form.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email))e.email="Invalid email";
      if(!form.contactPerson.trim())e.contactPerson="Required";
    }
    if(s===2){
      form.brands.forEach((b,i)=>{if(!b.name.trim())e[`brand_${i}`]="Brand name required";});
    }
    setErrs(e);return Object.keys(e).length===0;
  };

  const handleNext=()=>{if(validate(step))setStep(s=>s+1);};
  const handleSave=()=>{if(validate(2))onSave(form);};

  const STEPS=[{n:1,label:"Agency Info"},{n:2,label:"Brands"}];

  return(
    <div style={{display:"flex",flexDirection:"column",gap:0}}>
      {/* Step indicator */}
      <div style={{display:"flex",alignItems:"flex-start",marginBottom:20}}>
        {STEPS.map((s,i)=>{
          const done=step>s.n,active=step===s.n;
          return(
            <Fragment key={s.n}>
              {i>0&&<div style={{flex:1,height:2,marginTop:13,background:done?"var(--brand)":"var(--border-c)",transition:"background .3s"}}/>}
              <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:4,cursor:done?"pointer":"default",minWidth:0}}
                onClick={done?()=>{setErrs({});setStep(s.n);}:undefined}>
                <div style={{width:26,height:26,borderRadius:"50%",display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:800,flexShrink:0,background:done||active?"var(--brand)":"var(--bg3)",color:done||active?"#fff":"var(--text3)",boxShadow:active?"0 0 0 3px var(--brand)22":undefined,transition:"all .2s"}}>
                  {done?"✓":s.n}
                </div>
                <span style={{fontSize:10,fontWeight:active?700:500,color:active?"var(--brand)":done?"var(--text2)":"var(--text3)",whiteSpace:"nowrap"}}>{s.label}</span>
              </div>
            </Fragment>
          );
        })}
      </div>

      {/* Step 1: Agency Info */}
      {step===1&&(
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"10px 16px"}}>
            <FF id="ag-name" label="Agency Name" required err={errs.name} style={{gridColumn:"1/-1"}}>
              <input id="ag-name" className={`form-input ${errs.name?"error":""}`} value={form.name} onChange={e=>set("name",e.target.value)} placeholder="e.g. QVT Media Nigeria"/>
            </FF>
            <FF id="ag-industry" label="Industry">
              <select id="ag-industry" className="form-input" value={form.industry} onChange={e=>set("industry",e.target.value)}>
                {["Media","Advertising","PR & Communications","Digital","OOH","Production","Other"].map(o=><option key={o}>{o}</option>)}
              </select>
            </FF>
            <FF id="ag-reg" label="RC / Registration Number">
              <input id="ag-reg" className="form-input" value={form.regNumber} onChange={e=>set("regNumber",e.target.value)} placeholder="RC 123456"/>
            </FF>
            <FF id="ag-contact" label="Primary Contact Person" required err={errs.contactPerson}>
              <input id="ag-contact" className={`form-input ${errs.contactPerson?"error":""}`} value={form.contactPerson} onChange={e=>set("contactPerson",e.target.value)} placeholder="Full name"/>
            </FF>
            <FF id="ag-role" label="Contact Role / Title">
              <input id="ag-role" className="form-input" value={form.contactRole} onChange={e=>set("contactRole",e.target.value)} placeholder="e.g. Managing Director"/>
            </FF>
            <FF id="ag-email" label="Email Address" required err={errs.email}>
              <input id="ag-email" type="email" className={`form-input ${errs.email?"error":""}`} value={form.email} onChange={e=>set("email",e.target.value)} placeholder="agency@example.com"/>
            </FF>
            <FF id="ag-phone" label="Phone Number">
              <input id="ag-phone" className="form-input" value={form.phone} onChange={e=>set("phone",e.target.value)} placeholder="+234 800 000 0000"/>
            </FF>
            <FF id="ag-website" label="Website (optional)">
              <input id="ag-website" className="form-input" value={form.website} onChange={e=>set("website",e.target.value)} placeholder="www.agency.com"/>
            </FF>
            <FF id="ag-address" label="Office Address" style={{gridColumn:"1/-1"}}>
              <input id="ag-address" className="form-input" value={form.address} onChange={e=>set("address",e.target.value)} placeholder="Street, City, State"/>
            </FF>
            <FF id="ag-status" label="Status">
              <select id="ag-status" className="form-input" value={form.status} onChange={e=>set("status",e.target.value)}>
                {["active","inactive","prospect"].map(s=><option key={s}>{s}</option>)}
              </select>
            </FF>
          </div>
        </div>
      )}

      {/* Step 2: Brands */}
      {step===2&&(
        <div>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
            <div>
              <div style={{fontSize:13,fontWeight:600,color:"var(--text)"}}>Brands Under {form.name||"this Agency"}</div>
              <div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>Add all brands this agency manages. You can add more later.</div>
            </div>
            <button type="button" className="btn btn-sm btn-primary" onClick={addBrand}>+ Add Brand</button>
          </div>

          {form.brands.length===0?(
            <div style={{padding:"32px 16px",background:"var(--bg3)",borderRadius:10,textAlign:"center",border:"2px dashed var(--border-c)"}}>
              <div style={{fontSize:24,marginBottom:8}}>🏷</div>
              <div style={{fontSize:13,fontWeight:600,color:"var(--text2)",marginBottom:4}}>No brands added yet</div>
              <div style={{fontSize:11,color:"var(--text3)",marginBottom:12}}>Click "+ Add Brand" to register brands managed by this agency</div>
              <button type="button" className="btn btn-primary btn-sm" onClick={addBrand}>+ Add First Brand</button>
            </div>
          ):(
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              {form.brands.map((b,i)=>(
                <div key={i} style={{background:"var(--bg2)",border:"1px solid var(--border-c)",borderRadius:10,padding:12}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                    <div style={{fontSize:11,fontWeight:700,color:"var(--brand)"}}>Brand {i+1}</div>
                    <button type="button" className="btn btn-sm btn-ghost" style={{color:"#A32D2D",padding:"2px 6px"}} onClick={()=>removeBrand(i)}>✕ Remove</button>
                  </div>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"8px 12px"}}>
                    <FF id={`bn-${i}`} label="Brand Name" err={errs[`brand_${i}`]} style={{gridColumn:"1/-1"}}>
                      <input className="form-input" value={b.name} onChange={e=>setBrand(i,"name",e.target.value)} placeholder="e.g. Nivea, MTN, Peak Milk"/>
                    </FF>
                    <FF id={`bi-${i}`} label="Industry / Category">
                      <input className="form-input" value={b.industry} onChange={e=>setBrand(i,"industry",e.target.value)} placeholder="e.g. FMCG, Telecom"/>
                    </FF>
                    <FF id={`bc-${i}`} label="Brand Contact Person">
                      <input className="form-input" value={b.contact} onChange={e=>setBrand(i,"contact",e.target.value)} placeholder="Marketing manager"/>
                    </FF>
                    <FF id={`be-${i}`} label="Brand Email">
                      <input className="form-input" type="email" value={b.email} onChange={e=>setBrand(i,"email",e.target.value)} placeholder="brand@client.com"/>
                    </FF>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Navigation */}
      <div style={{display:"flex",justifyContent:"space-between",paddingTop:14,borderTop:"1px solid var(--border-c)",marginTop:16}}>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <div style={{display:"flex",gap:8}}>
          {step>1&&<button className="btn btn-ghost" onClick={()=>{setErrs({});setStep(s=>s-1);}}>← Back</button>}
          {step<2&&<button className="btn btn-primary" onClick={handleNext}>Continue →</button>}
          {step===2&&<button className="btn btn-primary" onClick={handleSave}>Save Agency</button>}
        </div>
      </div>
    </div>
  );
}

/* ═══ CLIENTS ═══ */
const ECLI={name:"",type:"Client",industry:"",contact:"",email:""};
const ClientsPage = React.memo(function ClientsPage({clients,setClients,toast,user,addAudit,onOnboard,onOpenProfile}){
  const [tab,setTab]=useState("all");const [search,setSearch]=useState("");
  const [showF,setShowF]=useState(false);const [eid,setEid]=useState(null);
  const [form,setForm]=useState(ECLI);const [errs,setErrs]=useState({});
  const [selected,setSelected]=useState(new Set());
  const [showAgencyForm,setShowAgencyForm]=useState(false);
  const [editAgencyId,setEditAgencyId]=useState(null);
  const [viewAgency,setViewAgency]=useState(null);
  const canEdit=user.permissions.includes("clients");

  const agencies=clients.filter(r=>r.type==="Agency");

  const filtered=clients.filter(r=>{
    if(tab==="clients"&&r.type!=="Client")return false;
    if(tab==="vendors"&&r.type!=="Vendor")return false;
    if(tab==="agencies"&&r.type!=="Agency")return false;
    if(search&&!`${r.name}${r.contact||""}${r.contactPerson||""}${r.industry}`.toLowerCase().includes(search.toLowerCase()))return false;
    return true;
  });
  const val=()=>{const e={};if(!form.name.trim())e.name="Required";if(form.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email))e.email="Invalid email";setErrs(e);return!Object.keys(e).length;};
  const openNew=()=>{if(!canEdit)return;setForm(ECLI);setEid(null);setErrs({});setShowF(true);};
  const openEdit=r=>{if(!canEdit)return;setForm({name:r.name,type:r.type,industry:r.industry,contact:r.contact,email:r.email});setEid(r.id);setErrs({});setShowF(true);};
  const save=()=>{if(!val())return;if(eid){setClients(p=>p.map(r=>r.id===eid?{...r,...form}:r));toast("Updated");addAudit("updated","Client",eid,`Updated ${form.name}`,"update");}else{const px=form.type==="Client"?"C":"V";const n=Math.max(0,...clients.filter(c=>c.id.startsWith(px)).map(c=>parseInt(c.id.slice(1))||0))+1;const newId=`${px}${String(n).padStart(3,"0")}`;setClients(p=>[...p,{id:newId,...form,spend:0,status:"active"}]);toast(`${form.type} added`);addAudit("created","Client",newId,`Added ${form.name}`,"create");}setShowF(false);};
  const del=id=>{if(!canEdit||!confirm("Delete?"))return;const r=clients.find(c=>c.id===id);setClients(p=>p.filter(c=>c.id!==id));addAudit("deleted","Client",id,`Deleted ${r?.name}`,"delete");toast("Deleted","error");};

  const saveAgency=(data)=>{
    if(editAgencyId){
      setClients(p=>p.map(r=>r.id===editAgencyId?{...r,...data,type:"Agency"}:r));
      toast("Agency updated","success");addAudit("updated","Agency",editAgencyId,`Updated ${data.name}`,"update");
    }else{
      const n=Math.max(0,...clients.filter(c=>c.id.startsWith("AG")).map(c=>parseInt(c.id.slice(2))||0))+1;
      const newId=`AG${String(n).padStart(3,"0")}`;
      setClients(p=>[...p,{id:newId,...data,type:"Agency",spend:0}]);
      toast("Agency registered","success");addAudit("created","Agency",newId,`Registered agency ${data.name}`,"create");
    }
    setShowAgencyForm(false);setEditAgencyId(null);
  };

  const delAgency=id=>{if(!canEdit||!confirm("Delete this agency and all its brands?"))return;const r=clients.find(c=>c.id===id);setClients(p=>p.filter(c=>c.id!==id));addAudit("deleted","Agency",id,`Deleted ${r?.name}`,"delete");toast("Agency deleted","error");};

  const toggleSel=id=>setSelected(s=>{const n=new Set(s);n.has(id)?n.delete(id):n.add(id);return n;});
  const toggleAll=()=>setSelected(s=>s.size===filtered.length?new Set():new Set(filtered.map(r=>r.id)));
  const bulkExport=()=>{const rows=[["ID","Name","Type","Industry","Contact","Email"],...clients.filter(c=>selected.has(c.id)).map(c=>[c.id,c.name,c.type,c.industry,c.contact||c.contactPerson||"",c.email])];const csv=rows.map(r=>r.map(c=>`"${c}"`).join(",")).join("\n");const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);a.download="clients.csv";a.click();toast(`Exported`,"info");};

  return(
    <div>
      {showF&&(<Modal title={eid?"Edit":"Add Client / Vendor"} onClose={()=>setShowF(false)}>
        <FF id="tp" label="Type"><select id="tp" className="form-input" value={form.type} onChange={e=>setForm(f=>({...f,type:e.target.value}))}><option>Client</option><option>Vendor</option></select></FF>
        <FF id="nm" label="Name" required err={errs.name}><input id="nm" className={`form-input ${errs.name?"error":""}`} value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))}/></FF>
        <div className="form-grid"><FF id="in" label="Industry"><input id="in" className="form-input" value={form.industry} onChange={e=>setForm(f=>({...f,industry:e.target.value}))}/></FF><FF id="co" label="Contact"><input id="co" className="form-input" value={form.contact} onChange={e=>setForm(f=>({...f,contact:e.target.value}))}/></FF></div>
        <FF id="em" label="Email" err={errs.email}><input id="em" type="email" className={`form-input ${errs.email?"error":""}`} value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))}/></FF>
        <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:8}}><button className="btn" onClick={()=>setShowF(false)}>Cancel</button><button className="btn btn-primary" onClick={save}>{eid?"Save":"Add"}</button></div>
      </Modal>)}

      {showAgencyForm&&(
        <Modal title={editAgencyId?"Edit Agency":"Register Agency"} onClose={()=>{setShowAgencyForm(false);setEditAgencyId(null);}}>
          <AgencyForm
            initial={editAgencyId?clients.find(c=>c.id===editAgencyId):null}
            onSave={saveAgency}
            onClose={()=>{setShowAgencyForm(false);setEditAgencyId(null);}}
          />
        </Modal>
      )}

      {viewAgency&&(
        <Modal title="Agency Profile" onClose={()=>setViewAgency(null)}>
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            <div style={{display:"flex",alignItems:"center",gap:12,paddingBottom:14,borderBottom:"1px solid var(--border-c)"}}>
              <div style={{width:52,height:52,borderRadius:12,background:"var(--brand)",display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontWeight:800,fontSize:18,flexShrink:0}}>{viewAgency.name.slice(0,2).toUpperCase()}</div>
              <div>
                <div style={{fontWeight:700,fontSize:15,color:"var(--text)"}}>{viewAgency.name}</div>
                <div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>{viewAgency.industry} · {viewAgency.regNumber||"No RC"}</div>
                <SBadge s={viewAgency.status}/>
              </div>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"8px 20px",fontSize:12}}>
              {[["Contact",viewAgency.contactPerson],["Role",viewAgency.contactRole],["Email",viewAgency.email],["Phone",viewAgency.phone],["Website",viewAgency.website],["Address",viewAgency.address]].map(([l,v])=>v?(
                <div key={l}><div style={{fontSize:10,fontWeight:600,color:"var(--text3)",textTransform:"uppercase",letterSpacing:".05em",marginBottom:2}}>{l}</div><div style={{color:"var(--text)"}}>{v}</div></div>
              ):null)}
            </div>
            <div>
              <div style={{fontSize:11,fontWeight:700,color:"var(--text2)",textTransform:"uppercase",letterSpacing:".06em",marginBottom:8}}>Brands ({(viewAgency.brands||[]).length})</div>
              {(viewAgency.brands||[]).length===0?(
                <div style={{fontSize:12,color:"var(--text3)",fontStyle:"italic"}}>No brands registered</div>
              ):(
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  {(viewAgency.brands||[]).map((b,i)=>(
                    <div key={i} style={{background:"var(--bg3)",borderRadius:8,padding:"10px 12px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                      <div>
                        <div style={{fontWeight:600,fontSize:13,color:"var(--text)"}}>{b.name}</div>
                        <div style={{fontSize:11,color:"var(--text3)",marginTop:1}}>{b.industry||""}{b.contact?` · ${b.contact}`:""}</div>
                      </div>
                      {b.email&&<a href={`mailto:${b.email}`} style={{fontSize:11,color:"var(--brand)"}}>{b.email}</a>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {canEdit&&(
              <div style={{display:"flex",gap:8,paddingTop:8,borderTop:"1px solid var(--border-c)"}}>
                {onOpenProfile&&<button className="btn btn-sm" onClick={()=>{onOpenProfile(viewAgency.id);setViewAgency(null);}}>👥 CRM Profile</button>}
                <button className="btn btn-sm btn-edit" onClick={()=>{setEditAgencyId(viewAgency.id);setShowAgencyForm(true);setViewAgency(null);}}>✎ Edit Agency</button>
                <button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={()=>{delAgency(viewAgency.id);setViewAgency(null);}}>Delete</button>
              </div>
            )}
          </div>
        </Modal>
      )}

      <div className="stat-grid page-callout-grid partners-callout-grid" style={{gridTemplateColumns:"repeat(5,1fr)"}}>
        {[{l:"Agencies",v:agencies.length},{l:"Clients",v:clients.filter(r=>r.type==="Client").length},{l:"Vendors",v:clients.filter(r=>r.type==="Vendor").length},{l:"Active",v:clients.filter(r=>r.status==="active").length},{l:"Total Brands",v:agencies.reduce((a,ag)=>a+(ag.brands||[]).length,0)}].map(s=><div key={s.l} className="stat-card"><div className="stat-label">{s.l}</div><div className="stat-value">{s.v}</div></div>)}
      </div>

      <div className="card">
        <div className="card-header">
          <div className="tabs" style={{marginBottom:0}}>{["all","agencies","clients","vendors"].map(t=><button key={t} className={`tab ${tab===t?"active":""}`} onClick={()=>setTab(t)}>{t}</button>)}</div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
            <div className="search-bar"><span style={{color:"var(--text3)"}}>⌕</span><input placeholder="Search…" value={search} onChange={e=>setSearch(e.target.value)}/></div>
            {onOnboard&&canEdit&&<button className="btn btn-sm" style={{background:"#EAF3DE",color:"#3B6D11",borderColor:"rgba(59,109,17,.2)"}} onClick={onOnboard}>✦ Onboard</button>}
            {canEdit&&<button className="btn btn-sm" style={{background:"#E6F1FB",color:"#185FA5",borderColor:"rgba(24,95,165,.2)"}} onClick={()=>{setEditAgencyId(null);setShowAgencyForm(true);}}>+ Register Agency</button>}
            {canEdit&&tab!=="agencies"&&<button className="btn btn-primary" onClick={openNew}>+ Add</button>}
          </div>
        </div>

        {tab==="agencies"?(
          agencies.length===0?(
            <div style={{padding:"48px 24px",textAlign:"center",color:"var(--text3)"}}>
              <div style={{fontSize:32,marginBottom:8}}>🏢</div>
              <div style={{fontSize:14,fontWeight:600,marginBottom:4}}>No agencies registered</div>
              <div style={{fontSize:12,marginBottom:16}}>Register agencies and the brands they manage</div>
              {canEdit&&<button className="btn btn-primary" onClick={()=>{setEditAgencyId(null);setShowAgencyForm(true);}}>+ Register First Agency</button>}
            </div>
          ):(
            <div style={{display:"flex",flexDirection:"column",gap:10,padding:"4px 0"}}>
              {agencies.filter(a=>!search||a.name.toLowerCase().includes(search.toLowerCase())||a.contactPerson?.toLowerCase().includes(search.toLowerCase())).map(ag=>(
                <div key={ag.id} style={{border:"1px solid var(--border-c)",borderRadius:10,padding:"14px 16px",background:"var(--bg1)",cursor:"pointer",transition:"box-shadow .15s"}}
                  onClick={()=>setViewAgency(ag)}
                  onMouseEnter={e=>(e.currentTarget.style.boxShadow="0 2px 12px rgba(0,0,0,.08)")}
                  onMouseLeave={e=>(e.currentTarget.style.boxShadow="none")}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <div style={{width:40,height:40,borderRadius:10,background:"var(--brand)",display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontWeight:800,fontSize:14,flexShrink:0}}>{ag.name.slice(0,2).toUpperCase()}</div>
                      <div>
                        <div style={{fontWeight:700,fontSize:14,color:"var(--text)"}}>{ag.name}</div>
                        <div style={{fontSize:11,color:"var(--text3)",marginTop:1}}>{ag.industry} · {ag.contactPerson||"—"}{ag.contactRole?` (${ag.contactRole})`:""}</div>
                      </div>
                    </div>
                    <div style={{display:"flex",alignItems:"center",gap:8}}>
                      <SBadge s={ag.status}/>
                      {canEdit&&<div className="action-row" onClick={e=>e.stopPropagation()}>
                        <button className="btn btn-sm btn-edit" title="Edit agency" aria-label={`Edit agency ${ag.name}`} onClick={()=>{setEditAgencyId(ag.id);setShowAgencyForm(true);}}>✎ Edit</button>
                        <button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={()=>delAgency(ag.id)}>✕</button>
                      </div>}
                    </div>
                  </div>
                  {(ag.brands||[]).length>0&&(
                    <div style={{marginTop:10,paddingTop:10,borderTop:"1px solid var(--border-c)",display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
                      <span style={{fontSize:10,fontWeight:600,color:"var(--text3)",textTransform:"uppercase",letterSpacing:".05em",marginRight:2}}>Brands:</span>
                      {(ag.brands||[]).map((b,i)=>(
                        <span key={i} style={{fontSize:11,padding:"2px 8px",borderRadius:20,background:"var(--bg3)",border:"1px solid var(--border-c)",color:"var(--text2)",fontWeight:500}}>{b.name}</span>
                      ))}
                    </div>
                  )}
                  <div style={{marginTop:8,display:"flex",gap:16,fontSize:11,color:"var(--text3)"}}>
                    {ag.email&&<span>✉ {ag.email}</span>}
                    {ag.phone&&<span>📞 {ag.phone}</span>}
                    {ag.address&&<span>📍 {ag.address}</span>}
                  </div>
                </div>
              ))}
            </div>
          )
        ):(
          <>
            <div className="table-wrap"><table>
              <thead><tr><th><input type="checkbox" checked={selected.size===filtered.length&&filtered.length>0} onChange={toggleAll}/></th><th>Name</th><th>Type</th><th>Industry</th><th>Contact</th><th>Email</th><th>Status</th><th></th></tr></thead>
              <tbody>{filtered.length===0?<tr className="empty-row"><td colSpan={8}>No records</td></tr>
              :filtered.map(r=>(
                <tr key={r.id} style={{background:selected.has(r.id)?"var(--brand-light)":""}}>
                  <td><input type="checkbox" checked={selected.has(r.id)} onChange={()=>toggleSel(r.id)}/></td>
                  <td><div style={{display:"flex",alignItems:"center",gap:8}}><div className="avatar">{r.name.slice(0,2).toUpperCase()}</div><span style={{fontWeight:500}}>{r.name}</span></div></td>
                  <td><span className={`badge ${r.type==="Client"?"badge-purple":r.type==="Vendor"?"badge-blue":"badge-green"}`}>{r.type}</span></td>
                  <td style={{color:"var(--text2)"}}>{r.industry}</td>
                  <td>{r.contact||r.contactPerson||"—"}</td>
                  <td style={{color:"var(--text2)",fontSize:12}}><a href={`mailto:${r.email}`} style={{color:"inherit"}}>{r.email}</a></td>
                  <td><SBadge s={r.status}/></td>
                  <td><div className="action-row">{onOpenProfile&&<button className="btn btn-sm" title="Open CRM profile" aria-label={`Open CRM profile for ${r.name}`} onClick={()=>onOpenProfile(r.id)}>👥 Profile</button>}{canEdit&&<><button className="btn btn-sm btn-edit" title="Edit partner" aria-label={`Edit ${r.name}`} onClick={()=>openEdit(r)}>✎ Edit</button><button className="btn btn-sm btn-ghost" style={{color:"#A32D2D"}} onClick={()=>del(r.id)}>✕</button></>}</div></td>
                </tr>
              ))}</tbody>
            </table></div>
            {selected.size>0&&(<div className="bulk-bar"><span className="bulk-count">{selected.size}</span><span>selected</span><button className="btn btn-sm" style={{background:"#333",color:"#aaa",border:"0.5px solid #555"}} onClick={bulkExport}>Export CSV</button><button className="btn btn-sm" style={{background:"#5a1a1a",color:"#f88",border:"0.5px solid #7a2a2a"}} onClick={()=>{if(!canEdit||!confirm(`Delete ${selected.size} client${selected.size!==1?"s":""}? This cannot be undone.`))return;selected.forEach((id:any)=>{const r=clients.find(c=>c.id===id);setClients(p=>p.filter(c=>c.id!==id));addAudit("deleted","Client",id,`Bulk deleted ${r?.name}`,"delete");});toast(`Deleted ${selected.size} client${selected.size!==1?"s":""}`, "error");setSelected(new Set());}}>Delete</button><button className="btn btn-sm btn-ghost" style={{color:"#aaa",marginLeft:"auto"}} onClick={()=>setSelected(new Set())}>✕</button></div>)}
          </>
        )}
      </div>
    </div>
  );
});

/* ═══ CALENDAR ═══ */

// ── RO PDF export ────────────────────────────────────────────────────────────
function printRO(ro, settings={}){
  const DNAMES=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const sym=CURRENCIES[ro.currency||"NGN"]?.symbol||"₦";
  const fa=n=>sym+Number(n).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS});
  const totals=calcRoTotals(ro);
  const allEntries=getRoScheduleRows(ro)
    .flatMap((row:any)=>(row.schedule||[])
      .filter((s:any)=>Number(s.spots)>0)
      .map((s:any)=>({...s,rate:row.rate,timeSlot:row.timeSlot,programme:row.programme,materialDuration:row.materialDuration,materialTitle:row.materialTitle})))
    .sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
  const rows=allEntries.map(s=>{
    const dn=DNAMES[new Date(s.date+"T12:00:00").getDay()];
    const st=Number(s.spots)*Number(s.rate);
    return `<tr><td>${s.date}</td><td>${dn}</td><td>${s.timeSlot||"—"}</td><td style="text-align:center">${s.spots}</td><td style="text-align:right">${fa(s.rate)}</td><td style="text-align:right;font-weight:600">${fa(st)}</td></tr>`;
  }).join("");
  const statusColor=ro.status==="confirmed"?"#3B6D11":ro.status==="executed"?"#185FA5":ro.status==="sent"?"#854F0B":"#888";
  const html=`<!DOCTYPE html><html><head><title>Release Order ${ro.id}</title><style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:system-ui;color:#1a1a1a;padding:40px;max-width:760px;margin:auto;font-size:13px}.hdr{display:flex;justify-content:space-between;margin-bottom:32px}.brand{font-size:20px;font-weight:800;color:#534AB7}.badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:700;text-transform:uppercase;background:#f0f0f0;color:${statusColor};border:1px solid ${statusColor}}hr{border:none;border-top:1px solid #eee;margin:20px 0}.meta{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin-bottom:24px}.meta-block label{font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.5px;display:block;margin-bottom:3px}.meta-block span{font-size:13px;font-weight:600;color:#222}table{width:100%;border-collapse:collapse;margin-bottom:20px}th{text-align:left;font-size:11px;color:#999;padding:8px 10px;background:#f8f8f6;border-bottom:1px solid #eee}td{padding:9px 10px;border-bottom:1px solid #f4f4f4;font-size:12px}.total-row{display:flex;justify-content:flex-end;gap:32px;padding:12px 16px;background:#f8f8f6;border-radius:8px;font-weight:700;font-size:14px;margin-top:4px}.footer{margin-top:40px;font-size:11px;color:#bbb;text-align:center;border-top:1px solid #eee;padding-top:14px}</style></head><body>
  <div class="hdr"><div></div><div style="text-align:right"><h1 style="font-size:24px;font-weight:800;color:#534AB7">RELEASE ORDER</h1><p style="font-size:12px;color:#666;margin-top:2px"><b>${ro.id}</b></p><div class="badge" style="margin-top:6px">${ro.status}</div></div></div>
  <hr/>
  <div class="meta"><div class="meta-block"><label>Client</label><span>${ro.client}</span></div><div class="meta-block"><label>Vendor / Station</label><span>${ro.vendor}</span></div><div class="meta-block"><label>Campaign</label><span>${ro.campaign}</span></div><div class="meta-block"><label>Channel</label><span>${ro.channel||"—"}</span></div><div class="meta-block"><label>Period</label><span>${ro.start} → ${ro.end}</span></div><div class="meta-block"><label>MPO Ref</label><span>${ro.mpoId||"—"}</span></div></div>
  <hr/>
  <table><thead><tr><th>Date</th><th>Day</th><th>Time Slot</th><th style="text-align:center">Spots</th><th style="text-align:right">Rate</th><th style="text-align:right">Total</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="total-row"><span>Gross Total</span><span>${fa(totals.gross)}</span></div>
  <div class="total-row"><span>Net Total</span><span style="color:#534AB7">${fa(totals.netTotal)}</span></div>
  <div class="footer">Generated ${new Date().toLocaleDateString("en-NG",{day:"2-digit",month:"short",year:"numeric"})}</div>
  </body></html>`;
  const w=window.open("","_blank","width=820,height=960");w.document.write(html);w.document.close();w.onload=()=>w.print();
}

function printROCalendarLegacy(ro, settings={}){
  const DOW_SHORT=["SU","M","T","W","TH","FR","SA"];
  const MONTH_ABBR=["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
  const sym=CURRENCIES[ro.currency||"NGN"]?.symbol||"₦";
  const fa=(n:number)=>sym+Number(n).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS});
  const whtRate=Number(settings.whtRate??5);
  const totals=calcRoTotals(ro,whtRate);
  const statusColor=ro.status==="confirmed"?"#3B6D11":ro.status==="executed"?"#185FA5":ro.status==="sent"?"#854F0B":"#888";

  // ── Month / days setup ────────────────────────────────────────────────────
  const monthKey=ro.campaignMonth||ro.start?.slice(0,7)||"";
  const [yr,mo]=(monthKey?monthKey.split("-").map(Number):[null,null]) as [number|null,number|null];
  const daysInMonth=yr&&mo?new Date(yr,mo,0).getDate():31;
  const titleLabel=yr&&mo?`${MONTH_ABBR[mo-1]}-${String(yr).slice(2)} SCHEDULE`:"SCHEDULE";

  // ── Build per-day DOW row ─────────────────────────────────────────────────
  const dayDOW:string[]=Array.from({length:daysInMonth},(_,i)=>{
    if(!yr||!mo) return "";
    const date=`${yr}-${String(mo).padStart(2,"0")}-${String(i+1).padStart(2,"0")}`;
    return DOW_SHORT[new Date(`${date}T12:00:00`).getDay()];
  });

  // ── Build standalone rows: primary + each extra row independently ─────────
  const buildPdfRow=(slot:string,prog:string,duration:string,rate:number,matTitle:string,entries:any[])=>{
    const discountedRate=getRoDiscountedRate(rate,ro,whtRate);
    const daySpots=new Map<number,number>();
    entries.forEach((s:any)=>{
      const d=parseInt(s.date?.slice(8,10)||"0",10);
      if(d>0&&Number(s.spots)>0) daySpots.set(d,(daySpots.get(d)||0)+Number(s.spots));
    });
    const cells:Array<number|string>=Array.from({length:daysInMonth},(_,i)=>{const v=daySpots.get(i+1)||0;return v>0?v:"";});
    const rowTotal=[...daySpots.values()].reduce((a,v)=>a+v,0);
    const totalValue=discountedRate*rowTotal;
    const dayCells=cells.map(c=>`<td class="dc">${c}</td>`).join("");
    return {cells,rowTotal,totalValue,html:`<tr><td class="tb">${slot}</td><td class="pg">${prog}</td><td class="du">${duration}</td><td class="rt">${fa(discountedRate)}</td><td class="tv">${fa(totalValue)}</td>${dayCells}<td class="st">${rowTotal}</td><td class="mc">${matTitle}</td></tr>`};
  };
  const rows=getRoScheduleRows(ro).filter((row:any)=>(row.schedule||[]).some((entry:any)=>Number(entry.spots)>0)).map((row:any)=>buildPdfRow(row.timeSlot||"—",row.programme||"",displayRoMaterialDuration(row.materialDuration),readRoNumber(row.rate,0),row.materialTitle||"",row.schedule||[]));

  const grandSpots=rows.reduce((a,r)=>a+r.rowTotal,0);
  const grandValue=rows.reduce((a,r)=>a+r.totalValue,0);

  // ── Totals row ────────────────────────────────────────────────────────────
  const totalDayCells=Array.from({length:daysInMonth},(_,i)=>{
    const v=rows.reduce((a,r)=>a+(Number(r.cells[i])||0),0);
    return `<td class="dc" style="font-weight:700">${v>0?v:""}</td>`;
  }).join("");

  // ── Column header cells ───────────────────────────────────────────────────
  const dayNumCells=Array.from({length:daysInMonth},(_,i)=>`<th class="dc">${i+1}</th>`).join("");
  const dayDOWCells=dayDOW.map(d=>`<td class="dc dow">${d}</td>`).join("");

  const css=`*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;padding:20px 18px;font-size:11px}
@page{size:landscape;margin:10mm}
@media print{body{padding:0}}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:14px}
.brand{font-size:17px;font-weight:800;color:#1a2d5a}
.badge{display:inline-block;padding:2px 8px;border-radius:10px;font-size:9px;font-weight:700;text-transform:uppercase;color:${statusColor};border:1px solid ${statusColor}}
hr{border:none;border-top:1px solid #ddd;margin:10px 0}
.meta{display:grid;grid-template-columns:repeat(2,1fr);gap:8px 18px;margin-bottom:12px}
.meta label{font-size:8.5px;color:#999;text-transform:uppercase;letter-spacing:.4px;display:block;margin-bottom:1px}
.meta span{font-size:10.5px;font-weight:600;color:#222}
.sched-title{text-align:center;font-weight:800;font-size:12px;letter-spacing:.18em;color:#1a2d5a;padding:8px 0 5px;text-transform:uppercase}
table{width:100%;border-collapse:collapse;table-layout:auto}
th,td{border:1px solid #9aabcc;text-align:center;padding:2px 2px;font-size:8.5px;white-space:nowrap}
.th-hdr{background:#1a2d5a;color:#fff;font-weight:700;font-size:9px;text-transform:uppercase;letter-spacing:.06em;padding:5px 3px}
.th-side{background:#1a2d5a;color:#fff;font-weight:700;font-size:8.5px;text-align:left;padding:4px 5px}
.dc{width:18px;min-width:16px;font-size:8px;padding:2px 1px;background:#dde6f7}
.dow{background:#c8d5ee;font-weight:700;color:#1a2d5a;font-size:7.5px}
.tb{text-align:left;padding:3px 5px;font-weight:700;font-size:9px;min-width:72px;background:#fff}
.pg{text-align:left;padding:3px 5px;font-size:9px;min-width:80px;background:#fff}
.du{text-align:left;padding:3px 5px;font-size:8px;min-width:74px;background:#fff}
.rt{text-align:right;padding:3px 5px;font-size:8px;min-width:56px;background:#fff}
.tv{text-align:right;padding:3px 5px;font-size:8px;min-width:68px;background:#fff;font-weight:700}
.dc.spot{font-weight:800;color:#1a2d5a}
.st{font-weight:800;font-size:10px;color:#1a2d5a;background:#dde6f7;min-width:34px}
.mc{text-align:left;padding:3px 5px;font-size:8.5px;min-width:90px;background:#fff}
.tr-tot td{background:#eef3ff;font-weight:700}
.cst{width:300px;border-collapse:collapse;font-size:10px}
.cst thead th{background:#1a2d5a;color:#fff;font-weight:700;font-size:9px;letter-spacing:.08em;text-transform:uppercase;padding:5px 10px;text-align:left}
.cst tbody td{padding:4px 10px;border-bottom:1px solid #e8ecf4;color:#222}
.cst tbody td:last-child{text-align:right;font-weight:600;min-width:90px}
.cst .neg td:last-child{color:#a32d2d}
.cst .subtotal td{font-weight:700;border-top:1.5px solid #9aabcc;border-bottom:1.5px solid #9aabcc;background:#f4f7fc}
.cst .payable td{font-weight:800;font-size:11px;color:#1a2d5a;background:#e6eef9;border-top:2px solid #1a2d5a}
.footer{margin-top:14px;font-size:8.5px;color:#bbb;text-align:center;border-top:1px solid #eee;padding-top:8px}`;

  const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Release Order ${ro.id}</title><style>${css}</style></head><body>
<div class="hdr">
  <div></div>
  <div style="text-align:right"><div style="font-size:15px;font-weight:800;color:#1a2d5a">RELEASE ORDER</div><div style="font-size:9.5px;color:#666;margin-top:2px"><b>${ro.id}</b></div><div class="badge" style="margin-top:4px">${ro.status}</div></div>
</div>
<hr/>
<div class="meta">
  <div><label>Client</label><span>${ro.client}</span></div>
  <div><label>Vendor / Station</label><span>${ro.vendor}</span></div>
  <div><label>Campaign</label><span>${ro.campaign}</span></div>
  <div><label>Channel</label><span>${ro.channel||"—"}</span></div>
  <div><label>Period</label><span>${yr&&mo?new Date(yr,mo-1,1).toLocaleDateString("en-NG",{month:"long",year:"numeric"}):(ro.start||"—")}</span></div>
  <div><label>MPO Ref</label><span>${ro.mpoId||"—"}</span></div>
  <div><label>Status</label><span>${ro.status}</span></div>
  <div><label>Currency</label><span>${ro.currency||"NGN"}</span></div>
</div>
<hr/>
<div class="sched-title">${titleLabel}</div>
<table>
  <thead>
    <tr>
      <th class="th-side" rowspan="3" style="vertical-align:middle">Time Belt</th>
      <th class="th-side" rowspan="3" style="vertical-align:middle">Programme</th>
      <th class="th-side" rowspan="3" style="vertical-align:middle">Duration</th>
      <th class="th-side" rowspan="3" style="vertical-align:middle;text-align:right">Rate</th>
      <th class="th-side" rowspan="3" style="vertical-align:middle;text-align:right">Total Value</th>
      <th class="th-hdr" colspan="${daysInMonth}">S C H E D U L E</th>
      <th class="th-hdr" rowspan="3" style="vertical-align:middle;min-width:34px">NO OF<br/>SPOTS</th>
      <th class="th-hdr" rowspan="3" style="vertical-align:middle;text-align:left;padding-left:5px;min-width:90px">MATERIAL TITLE/<br/>SPECIFICATION</th>
    </tr>
    <tr>${dayNumCells}</tr>
    <tr>${dayDOWCells}</tr>
  </thead>
  <tbody>
    ${rows.map(r=>r.html).join("")}
    <tr class="tr-tot">
      <td colspan="4" style="text-align:right;padding-right:6px;font-size:9px;font-weight:700">TOTAL</td>
      <td class="tv">${fa(grandValue)}</td>
      ${totalDayCells}
      <td class="st">${grandSpots}</td>
      <td class="mc"></td>
    </tr>
  </tbody>
</table>
<div class="footer">Generated ${new Date().toLocaleDateString("en-NG",{day:"2-digit",month:"short",year:"numeric"})}</div>
</body></html>`;
  const w=window.open("","_blank","width=900,height=1200");w.document.write(html);w.document.close();w.onload=()=>w.print();
}

// ── RO Excel/CSV export ───────────────────────────────────────────────────────
async function exportROExcel(ro, settings={}){
  const whtRate=Number((settings as any).whtRate??5);
  const XLS=await import("xlsx-js-style");
  const DOW=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const numFmt="#,##0.00";
  const monthKey=ro.campaignMonth||ro.start?.slice(0,7)||"";
  const [mYr,mMo]=(monthKey||"2026-01").split("-").map(Number);
  const daysInMonth=new Date(mYr,mMo,0).getDate();
  const allDays=Array.from({length:daysInMonth},(_,i)=>i+1);
  const allDates=allDays.map(d=>new Date(mYr,mMo-1,d));
  const campaignMonthLabel=monthKey
    ?new Date(monthKey+"-01T12:00:00").toLocaleDateString("en-NG",{month:"long",year:"numeric"})
    :"—";
  const campaignMonthUpper=campaignMonthLabel.toUpperCase();
  const companyName=String((settings as any).companyName||"MediaHub").toUpperCase();
  const NCOLS=5+daysInMonth+2;

  const thin=(rgb="000000")=>({style:"thin",color:{rgb}});
  const med=(rgb="000000")=>({style:"medium",color:{rgb}});
  const makeBorder=({top=false,bottom=false,left=false,right=false}={})=>({
    top:top?med():thin(),
    bottom:bottom?med():thin(),
    left:left?med():thin(),
    right:right?med():thin(),
  });
  const txt=(v,s)=>({v:v??"",t:"s",s});
  const num=(v,s)=>({v:v??0,t:"n",z:numFmt,s});
  const numi=(v,s)=>({v:v??0,t:"n",z:"#,##0",s});
  const blank=()=>({v:"",t:"s",s:{}});
  const blanks=n=>Array.from({length:n},blank);

  const companyS={font:{bold:true,sz:17,color:{rgb:"1F3E74"}},alignment:{horizontal:"left",vertical:"center"}};
  const releaseLeftS={font:{bold:true,sz:12,color:{rgb:"000000"}},border:makeBorder({top:true,bottom:true,left:true}),alignment:{horizontal:"center",vertical:"center"}};
  const releaseRightS={border:makeBorder({top:true,bottom:true,right:true}),alignment:{horizontal:"center",vertical:"center"}};
  const monthS={font:{bold:true,sz:11,color:{rgb:"000000"}},fill:{fgColor:{rgb:"FFC000"}},border:makeBorder({top:true,bottom:true,left:true,right:true}),alignment:{horizontal:"center",vertical:"center"}};
  const scheduleHeaderFill={fgColor:{rgb:"11A7D8"}};
  const scheduleCellFill={fgColor:{rgb:"FFFFFF"}};
  const metaLabelBase={font:{bold:true,sz:10,color:{rgb:"000000"}},fill:{fgColor:{rgb:"FFFFFF"}},alignment:{horizontal:"left",vertical:"center"}};
  const metaValueBase={font:{bold:true,sz:10,color:{rgb:"000000"}},fill:{fgColor:{rgb:"FFFFFF"}},alignment:{horizontal:"left",vertical:"center"}};

  const row0=[txt(companyName,companyS),...blanks(NCOLS-1)];
  const row1=blanks(NCOLS);
  const row2=[txt("RELEASE ORDER",releaseLeftS),txt("",releaseRightS),...blanks(NCOLS-2)];

  const metaFields=[
    ["RO Number:", ro.id||""],
    ["Brand:", ro.client||""],
    ["Vendor / Station:", ro.vendor||""],
    ["Campaign:", ro.campaign||""],
    ["Channel:", ro.channel||""],
    ["Period:", campaignMonthLabel],
    ["Currency:", ro.currency||"NGN"],
  ];
  const metaRows=metaFields.map(([lbl,val],index)=>{
    const top=index===0;
    const bottom=index===metaFields.length-1;
    return [
      txt(lbl,{...metaLabelBase,border:makeBorder({top,bottom,left:true})}),
      txt(val,{...metaValueBase,border:makeBorder({top,bottom,right:true})}),
      ...blanks(NCOLS-2),
    ];
  });

  const monthRow=[txt(campaignMonthUpper,monthS),...blanks(NCOLS-1)];
  const scheduleColumns=[
    "TIME BELT (CAT)",
    "PROGRAMME",
    "MATERIAL DURATION",
    "RATE",
    "TOTAL VALUE",
    ...allDays,
    "NO OF SPOTS",
    "MATERIAL TITLE",
  ];
  const headerStyle=(colIndex,isBottom=false)=>({
    font:{bold:true,sz:10,color:{rgb:"000000"}},
    fill:scheduleHeaderFill,
    border:makeBorder({
      top:true,
      bottom:isBottom,
      left:colIndex===0,
      right:colIndex===NCOLS-1,
    }),
    alignment:{horizontal:"center",vertical:"center",wrapText:true},
  });
  const dayNameStyle=(colIndex,hasBodyRows)=>({
    font:{bold:true,sz:9,color:{rgb:"000000"}},
    fill:scheduleHeaderFill,
    border:makeBorder({
      bottom:!hasBodyRows,
      left:colIndex===0,
      right:colIndex===NCOLS-1,
    }),
    alignment:{horizontal:"center",vertical:"center"},
  });

  const scheduleRows=getRoScheduleRows(ro).filter((row:any)=>(row.schedule||[]).some((entry:any)=>Number(entry.spots)>0)).map((row:any)=>({
    timeSlot:row.timeSlot||"—",
    programme:row.programme||"ROS",
    materialDuration:displayRoMaterialDuration(row.materialDuration),
    materialTitle:row.materialTitle||"",
    rate:getRoDiscountedRate(row.rate,ro,whtRate),
    entries:row.schedule||[],
  }));
  const scheduleRowData=scheduleRows.map((row)=>{
    const spotsMap=new Map();
    row.entries.filter(s=>Number(s.spots)>0)
      .forEach(s=>{const day=new Date(s.date+"T12:00:00").getDate();spotsMap.set(day,(spotsMap.get(day)||0)+Number(s.spots));});
    const rowTotal=[...spotsMap.values()].reduce((a,v)=>a+v,0);
    return {...row,spotsMap,rowTotal,totalValue:row.rate*rowTotal};
  });
  const bodyStyle=(colIndex,align="center")=>({
    font:{sz:10,color:{rgb:"000000"}},
    fill:scheduleCellFill,
    border:makeBorder({left:colIndex===0,right:colIndex===NCOLS-1}),
    alignment:{horizontal:align,vertical:"center"},
  });
  const dataRows=scheduleRowData.map((row)=>{
    return [
      txt(row.timeSlot,bodyStyle(0)),
      txt(row.programme,bodyStyle(1)),
      txt(row.materialDuration,bodyStyle(2)),
      num(row.rate,{...bodyStyle(3),alignment:{horizontal:"right",vertical:"center"}}),
      num(row.totalValue,{...bodyStyle(4),alignment:{horizontal:"right",vertical:"center"}}),
      ...allDays.map((d,offset)=>row.spotsMap.has(d)?numi(row.spotsMap.get(d),bodyStyle(5+offset)):txt("",bodyStyle(5+offset))),
      numi(row.rowTotal,{...bodyStyle(NCOLS-2),font:{bold:true,sz:10,color:{rgb:"000000"}}}),
      txt(row.materialTitle,bodyStyle(NCOLS-1)),
    ];
  });
  const totalBodyStyle=(colIndex,align="center")=>({
    ...bodyStyle(colIndex,align),
    font:{bold:true,sz:10,color:{rgb:"000000"}},
    fill:{fgColor:{rgb:"EAF2F8"}},
    border:makeBorder({bottom:true,left:colIndex===0,right:colIndex===NCOLS-1}),
  });
  const dayTotals=allDays.map(d=>scheduleRowData.reduce((sum,row)=>sum+(Number(row.spotsMap.get(d))||0),0));
  const scheduleGrandTotal=dayTotals.reduce((sum,v)=>sum+v,0);
  const valueGrandTotal=scheduleRowData.reduce((sum,row)=>sum+(Number(row.totalValue)||0),0);
  const scheduleTotalRow=[
    txt("TOTAL",totalBodyStyle(0,"left")),
    txt("",totalBodyStyle(1)),
    txt("",totalBodyStyle(2)),
    txt("",totalBodyStyle(3)),
    num(valueGrandTotal,totalBodyStyle(4,"right")),
    ...dayTotals.map((v,offset)=>v>0?numi(v,totalBodyStyle(5+offset)):txt("",totalBodyStyle(5+offset))),
    numi(scheduleGrandTotal,totalBodyStyle(NCOLS-2)),
    txt("",totalBodyStyle(NCOLS-1)),
  ];
  const scheduleTotalRows=dataRows.length?[scheduleTotalRow]:[];


  const hdr1=scheduleColumns.map((value,colIndex)=>
    typeof value==="number"
      ?{v:value,t:"n",s:headerStyle(colIndex)}
      :txt(value,headerStyle(colIndex))
  );
  const hdr2=[
    txt("",dayNameStyle(0,dataRows.length>0)),
    txt("",dayNameStyle(1,dataRows.length>0)),
    txt("",dayNameStyle(2,dataRows.length>0)),
    txt("",dayNameStyle(3,dataRows.length>0)),
    txt("",dayNameStyle(4,dataRows.length>0)),
    ...allDates.map((d,offset)=>txt(DOW[d.getDay()],dayNameStyle(5+offset,dataRows.length>0))),
    txt("",dayNameStyle(NCOLS-2,dataRows.length>0)),
    txt("",dayNameStyle(NCOLS-1,dataRows.length>0)),
  ];

  const sheetData=[row0,row1,row2,...metaRows,blanks(NCOLS),monthRow,hdr1,hdr2,...dataRows,...scheduleTotalRows];
  const ws=XLS.utils.aoa_to_sheet(sheetData);
  const metaStart=3;
  const calStart=metaStart+metaFields.length+1;
  ws["!merges"]=[
    {s:{r:0,c:0},e:{r:0,c:4}},
    {s:{r:2,c:0},e:{r:2,c:1}},
    {s:{r:calStart,c:0},e:{r:calStart,c:NCOLS-1}},
  ];
  ws["!cols"]=[{wch:20},{wch:26},{wch:22},{wch:12},{wch:16},...Array(daysInMonth).fill({wch:4}),{wch:14},{wch:24}];
  ws["!rows"]=[{hpt:22},{hpt:10},{hpt:18},...metaFields.map(()=>({hpt:18})),{hpt:12},{hpt:16},{hpt:18},{hpt:18},...dataRows.map(()=>({hpt:20})),...scheduleTotalRows.map(()=>({hpt:20}))];

  const wb=XLS.utils.book_new();
  XLS.utils.book_append_sheet(wb,ws,"Release Order");
  XLS.writeFile(wb,`${ro.id}_release_order.xlsx`);
}
// ── Schedule helper ───────────────────────────────────────────────────────────
function buildScheduleDays(start,end,existing=[],defaultRate=0){
  if(!start||!end||start>end) return [];
  const days=[];const cur=new Date(start+"T12:00:00");const last=new Date(end+"T12:00:00");
  while(cur<=last){
    // Use local getters to avoid UTC-offset date shifting (e.g. WAT UTC+1)
    const ds=`${cur.getFullYear()}-${String(cur.getMonth()+1).padStart(2,"0")}-${String(cur.getDate()).padStart(2,"0")}`;
    const ex=existing.find(e=>e.date===ds);
    days.push(ex||{date:ds,timeSlot:"",spots:0,rate:defaultRate});
    cur.setDate(cur.getDate()+1);
  }
  return days;
}

function getMonthBounds(monthKey){
  if(!monthKey) return {start:"",end:""};
  const [year,month]=monthKey.split("-").map(Number);
  if(!year||!month) return {start:"",end:""};
  const start=`${year}-${String(month).padStart(2,"0")}-01`;
  // Use getDate() instead of toISOString() to avoid UTC offset shifting
  const lastDay=new Date(year,month,0).getDate();
  const end=`${year}-${String(month).padStart(2,"0")}-${String(lastDay).padStart(2,"0")}`;
  return {start,end};
}

function calcRoTotals(ro, whtRate=0, dateFilter:any=null){
  const gross=getRoScheduleRows(ro).reduce((total:number,row:any)=>
    total+(row.schedule||[]).reduce((rowTotal:number,entry:any)=>{
      if(dateFilter&&!dateFilter(String(entry.date||"")))return rowTotal;
      return rowTotal+(Number(entry.spots)||0)*readRoNumber(row.rate,readRoNumber(entry.rate,0));
    },0),0);
  const volumeDiscountPct=Number(ro.volumeDiscount)||0;
  const agencyCommissionPct=Number(ro.agencyCommission)||0;
  const volumeDiscountAmount=gross*(volumeDiscountPct/100);
  const afterVolumeDiscount=gross-volumeDiscountAmount;
  const agencyCommissionAmount=afterVolumeDiscount*(agencyCommissionPct/100);
  const netTotal=afterVolumeDiscount-agencyCommissionAmount;
  const whtPct=Number(whtRate)||0;
  const whtAmount=netTotal*(whtPct/100);
  const amountPayable=netTotal-whtAmount;
  return {gross,volumeDiscountPct,agencyCommissionPct,volumeDiscountAmount,agencyCommissionAmount,netTotal,whtPct,whtAmount,amountPayable};
}

function getRoDiscountedRateFactor(ro:any,whtRate=0){
  const pct=(value:any)=>Math.max(0,Math.min(100,Number(value)||0))/100;
  return (1-pct(ro.volumeDiscount))*(1-pct(ro.agencyCommission))*(1-pct(whtRate));
}

function getRoDiscountedRate(rate:any,ro:any,whtRate=0){
  return readRoNumber(rate,0)*getRoDiscountedRateFactor(ro,whtRate);
}

function getRoScheduleValue(ro:any,whtRate=0,dateFilter:any=()=>true){
  const factor=getRoDiscountedRateFactor(ro,whtRate);
  return getRoScheduleRows(ro).reduce((total:number,row:any)=>
    total+(row.schedule||[]).reduce((rowTotal:number,entry:any)=>{
      const date=String(entry.date||"");
      if(!date||!dateFilter(date)) return rowTotal;
      const spots=readRoNumber(entry.spots,0);
      if(spots<=0) return rowTotal;
      const rate=readRoNumber(row.rate,readRoNumber(entry.rate,readRoNumber(ro.rate,0)));
      return rowTotal+(spots*rate*factor);
    },0),0);
}

const RO_MATERIAL_DURATION_OPTIONS=[
  '5" Secs',
  '10" Secs',
  '15" Secs Prime Time',
  '20" Secs',
  '30" Secs Prime Time',
  '30" Secs Off Peak',
  '45" Secs',
  '60" Secs Prime Time',
  '60" Secs Off Peak',
  '90" Secs',
  '120" Secs / 2 Mins',
  'Sponsored Mention',
  'Live Mention',
  'Product Placement',
  'Other',
];

function normalizeRoMaterialDuration(value){
  if(value===null||value===undefined) return "";
  const raw=String(value).trim();
  if(!raw) return "";
  if(RO_MATERIAL_DURATION_OPTIONS.includes(raw)) return raw;
  const lower=raw.toLowerCase();
  if(lower.includes("sponsored")) return "Sponsored Mention";
  if(lower.includes("live")) return "Live Mention";
  if(lower.includes("product")) return "Product Placement";
  const digits=raw.match(/\d+/)?.[0]||"";
  if(digits==="5") return '5" Secs';
  if(digits==="10") return '10" Secs';
  if(digits==="15") return '15" Secs Prime Time';
  if(digits==="20") return '20" Secs';
  if(digits==="30" && lower.includes("off")) return '30" Secs Off Peak';
  if(digits==="30") return '30" Secs Prime Time';
  if(digits==="45") return '45" Secs';
  if(digits==="60" && lower.includes("off")) return '60" Secs Off Peak';
  if(digits==="60") return '60" Secs Prime Time';
  if(digits==="90") return '90" Secs';
  if(digits==="120"||lower.includes("2 min")) return '120" Secs / 2 Mins';
  return raw;
}

function displayRoMaterialDuration(value){
  const normalized=normalizeRoMaterialDuration(value);
  return normalized||"—";
}

function readRoNumber(value, fallback=0){
  if(value===null||value===undefined||value==="") return fallback;
  const n=Number(value);
  return Number.isFinite(n)?n:fallback;
}

function normalizeRoScheduleEntries(entries:any[]=[], row:any={}, ro:any={}){
  const rate=readRoNumber(row.rate,readRoNumber(ro.rate,0));
  const timeSlot=row.timeSlot ?? ro.timeSlot ?? "";
  const programme=row.programme ?? ro.programme ?? "";
  const materialDuration=normalizeRoMaterialDuration(row.materialDuration ?? ro.materialDuration);
  const materialTitle=row.materialTitle ?? ro.materialTitle ?? "";
  return (entries||[]).map((entry:any)=>({
    ...entry,
    date:entry.date||"",
    spots:readRoNumber(entry.spots,0),
    rate:readRoNumber(entry.rate,rate),
    timeSlot:entry.timeSlot ?? timeSlot,
    programme:entry.programme ?? programme,
    materialDuration:normalizeRoMaterialDuration(entry.materialDuration ?? materialDuration),
    materialTitle:entry.materialTitle ?? materialTitle,
  }));
}

function normalizeRoScheduleRow(row:any={}, ro:any={}, fallbackId="row"){
  const rate=readRoNumber(row.rate,readRoNumber(ro.rate,0));
  const materialDuration=normalizeRoMaterialDuration(row.materialDuration ?? ro.materialDuration);
  return {
    ...row,
    id:row.id||fallbackId,
    timeSlot:row.timeSlot ?? ro.timeSlot ?? "",
    programme:row.programme ?? ro.programme ?? "",
    materialDuration,
    materialTitle:row.materialTitle ?? ro.materialTitle ?? "",
    rate,
    schedule:normalizeRoScheduleEntries(row.schedule||[],{...row,rate,materialDuration},ro),
  };
}

function getRoScheduleEntryFields(entry:any={}, row:any={}, ro:any={}){
  return {
    timeSlot:entry.timeSlot ?? row.timeSlot ?? ro.timeSlot ?? "",
    programme:entry.programme ?? row.programme ?? ro.programme ?? "",
    materialDuration:normalizeRoMaterialDuration(entry.materialDuration ?? row.materialDuration ?? ro.materialDuration),
    materialTitle:entry.materialTitle ?? row.materialTitle ?? ro.materialTitle ?? "",
    rate:readRoNumber(entry.rate,readRoNumber(row.rate,readRoNumber(ro.rate,0))),
  };
}

function getRoScheduleRowKey(fields:any){
  return [
    fields.timeSlot||"",
    fields.programme||"",
    fields.materialDuration||"",
    fields.materialTitle||"",
    String(readRoNumber(fields.rate,0)),
  ].join("||");
}

function completeRoScheduleRowDays(row:any, ro:any, fallbackId:string){
  const normalized=normalizeRoScheduleRow(row,ro,fallbackId);
  if(!ro?.start||!ro?.end) return normalized;
  return {
    ...normalized,
    schedule:normalizeRoScheduleEntries(
      buildScheduleDays(ro.start,ro.end,normalized.schedule,normalized.rate),
      normalized,
      ro
    ),
  };
}

function splitRoScheduleRow(row:any={}, ro:any={}, fallbackId="row"){
  const entries=row.schedule||[];
  if(!entries.length) return [completeRoScheduleRowDays(row,ro,fallbackId)];

  const groups:any[]=[];
  const groupsByKey=new Map<string,any>();
  entries.forEach((entry:any,index:number)=>{
    const fields=getRoScheduleEntryFields(entry,row,ro);
    const key=getRoScheduleRowKey(fields);
    if(!groupsByKey.has(key)){
      const group={key,fields,entries:[],firstIndex:index};
      groupsByKey.set(key,group);
      groups.push(group);
    }
    groupsByKey.get(key).entries.push({
      ...entry,
      _index:index,
      timeSlot:fields.timeSlot,
      programme:fields.programme,
      materialDuration:fields.materialDuration,
      materialTitle:fields.materialTitle,
      rate:fields.rate,
    });
  });

  const segments:any[]=[];
  groups.forEach(group=>{
    let current:any=null;
    let seenDates=new Set<string>();
    let previousDate="";

    group.entries.forEach((entry:any)=>{
      const {_index,...cleanEntry}=entry;
      const date=entry.date||"";
      const startsNewSegment=!current||
        (!!date&&seenDates.has(date))||
        (!!date&&!!previousDate&&date<previousDate);

      if(startsNewSegment){
        current={key:group.key,fields:group.fields,entries:[],firstIndex:_index};
        segments.push(current);
        seenDates=new Set<string>();
      }

      current.entries.push(cleanEntry);
      if(date) seenDates.add(date);
      previousDate=date||previousDate;
    });
  });

  return segments.sort((a,b)=>a.firstIndex-b.firstIndex).map((segment,index)=>completeRoScheduleRowDays({
    ...row,
    id:index===0?row.id||fallbackId:`${fallbackId}-${index+1}`,
    ...segment.fields,
    schedule:segment.entries,
  },ro,index===0?fallbackId:`${fallbackId}-${index+1}`));
}

function getRoScheduleRows(ro:any){
  if(!ro) return [];
  const primaryRows=splitRoScheduleRow({
    id:"primary",
    timeSlot:ro.timeSlot||"",
    programme:ro.programme||"",
    materialDuration:ro.materialDuration||"",
    materialTitle:ro.materialTitle||"",
    rate:ro.rate,
    schedule:ro.schedule||[],
  },ro,"primary");
  const extras=(ro.extraScheduleRows||[]).flatMap((row:any,index:number)=>splitRoScheduleRow(row,ro,`row-${index+2}`));
  return [...primaryRows,...extras];
}

function getRoVisibleScheduleRows(ro:any){
  return getRoScheduleRows(ro).filter((row:any)=>
    (row.schedule||[]).some((entry:any)=>Number(entry.spots)>0)||
    !!row.timeSlot||!!row.programme||!!row.materialTitle||!!row.materialDuration||Number(row.rate)>0
  );
}

function sumRoScheduleSpots(ro:any,dateFilter:any=null){
  return getRoScheduleRows(ro).reduce((total:number,row:any)=>
    total+(row.schedule||[]).reduce((rowTotal:number,entry:any)=>{
      if(dateFilter&&!dateFilter(String(entry.date||"")))return rowTotal;
      return rowTotal+readRoNumber(entry.spots,0);
    },0),0);
}

function roHasScheduleActivityInRange(ro:any,dateFilter:any){
  if(!dateFilter)return true;
  return getRoScheduleRows(ro).some((row:any)=>(row.schedule||[]).some((entry:any)=>
    (Number(entry.spots)||0)>0&&dateFilter(String(entry.date||""))));
}

function countRoActiveScheduleDays(ro:any){
  return getRoScheduleRows(ro).reduce((total:number,row:any)=>
    total+(row.schedule||[]).filter((entry:any)=>Number(entry.spots)>0).length,0);
}

function formatRoDailySchedule(row:any){
  const active=(row.schedule||[]).filter((entry:any)=>Number(entry.spots)>0);
  if(!active.length) return "—";
  return active.map((entry:any)=>{
    const day=entry.date?new Date(`${entry.date}T12:00:00`).toLocaleDateString("en-NG",{day:"2-digit",month:"short"}):"Date";
    return `${day}: ${readRoNumber(entry.spots,0)}`;
  }).join(", ");
}

function getRoCalendarCells(ro){
  const monthKey=ro.campaignMonth || ro.start?.slice(0,7) || "";
  if(!monthKey) return null;
  const [year,month]=monthKey.split("-").map(Number);
  if(!year||!month) return null;
  const firstDay=new Date(year,month-1,1).getDay();
  const daysInMonth=new Date(year,month,0).getDate();
  const scheduleByDate=new Map((ro.schedule||[]).map(s=>[s.date,s]));
  const leading=Array.from({length:firstDay},(_,i)=>({key:`blank-start-${i}`,empty:true}));
  const dates=Array.from({length:daysInMonth},(_,i)=>{
    const day=i+1;
    const date=`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
    return {key:date,date,day,entry:scheduleByDate.get(date)||null};
  });
  const trailingCount=(7-((leading.length+dates.length)%7))%7;
  const trailing=Array.from({length:trailingCount},(_,i)=>({key:`blank-end-${i}`,empty:true}));
  return {
    label:new Date(`${monthKey}-01T12:00:00`).toLocaleDateString("en-NG",{month:"long",year:"numeric"}),
    cells:[...leading,...dates,...trailing]
  };
}

// ── RO form (create / edit) ───────────────────────────────────────────────────
const EMPTY_RO={mpoId:"",client:"",vendor:"",campaign:"",programme:"",materialTitle:"",materialDuration:"",campaignMonth:"",channel:"TV",start:"",end:"",status:"draft",currency:"NGN",rate:0,timeSlot:"",volumeDiscount:0,agencyCommission:0,schedule:[],extraScheduleRows:[],docs:[]};
function ROForm({initial,draftInitial,mpos,clients,user,settings,onSave,onClose}){
  const initialRate=initial?.rate ?? initial?.schedule?.find(s=>Number(s.rate)>0)?.rate ?? 0;
  const initialMonth=initial?.campaignMonth || initial?.start?.slice(0,7) || "";
  const initialTimeSlot=initial?.timeSlot ?? initial?.schedule?.find(s=>s.timeSlot)?.timeSlot ?? "";
  // ro.schedule is primary-only; extra rows live in ro.extraScheduleRows
  const initialPrimarySchedule=initial?(initial.schedule||[]):[];
  // Seed from: editing existing → initial, resuming draft chip → draftInitial, else blank
  const seed=initial?{...initial,campaignMonth:initialMonth,rate:initialRate,timeSlot:initialTimeSlot,schedule:initialPrimarySchedule,volumeDiscount:initial.volumeDiscount||0,agencyCommission:initial.agencyCommission||0,programme:initial.programme||"",materialTitle:initial.materialTitle||"",materialDuration:normalizeRoMaterialDuration(initial.materialDuration)}
    :draftInitial?.form?{...EMPTY_RO,...draftInitial.form,materialDuration:normalizeRoMaterialDuration(draftInitial.form.materialDuration)}:{...EMPTY_RO};
  const [form,setForm]=useState(seed);
  const [errs,setErrs]=useState({});
  const [step,setStep]=useState(draftInitial?.step||1);
  const [roRangeTo,setRoRangeTo]=useState("");
  // ── RO Draft persistence (queue) ─────────────────────────────────────────
  const roDraftIdRef=useRef<string|null>(draftInitial?.id||null);
  const [draftSavedAt,setDraftSavedAt]=useState<Date|null>(null);
  useEffect(()=>{
    if(initial)return; // don't draft-save edit mode
    if(!form.client&&!form.vendor&&!form.campaign&&step===1)return; // too empty
    if(!roDraftIdRef.current)roDraftIdRef.current=`rod_${Date.now()}`;
    upsertDraft(RO_DRAFTS_KEY,{id:roDraftIdRef.current,form,step,savedAt:new Date().toISOString(),label:draftLabel(form)});
    setDraftSavedAt(new Date());
  },[form,step]);
  const DNAMES=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const sym=CURRENCIES[form.currency||"NGN"]?.symbol||"₦";
  const fa=(n:number)=>sym+Number(n).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS});
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));

  const applyRateToSchedule=rate=>setForm(f=>({
    ...f,
    rate,
    schedule:f.schedule.map(s=>({...s,rate:Number(rate)||0}))
  }));

  const applyTimeSlotToSchedule=timeSlot=>setForm(f=>({
    ...f,
    timeSlot,
    schedule:f.schedule.map(s=>({...s,timeSlot}))
  }));

  const applyQuickScheduleAction=mode=>setForm(f=>({
    ...f,
    schedule:f.schedule.map(s=>({
      ...s,
      spots:mode==="clear"?0:1,
      timeSlot:f.timeSlot||s.timeSlot||""
    }))
  }));

  const toggleScheduleDay=(date)=>setForm(f=>({
    ...f,
    schedule:f.schedule.map(s=>s.date!==date?s:{...s,spots:Number(s.spots)>0?0:Math.max(1,Number(s.spots)||1),timeSlot:f.timeSlot||s.timeSlot||""})
  }));

  const onCampaignMonthChange=monthKey=>{
    const {start,end}=getMonthBounds(monthKey);
    setForm(f=>({
      ...f,
      campaignMonth:monthKey,
      start,
      end,
      schedule:buildScheduleDays(start,end,f.schedule,f.rate),
      extraScheduleRows:(f.extraScheduleRows||[]).map(r=>({
        ...r,
        schedule:buildScheduleDays(start,end,r.schedule,readRoNumber(r.rate,readRoNumber(f.rate,0)))
      }))
    }));
  };

  const setScheduleRow=(i,k,v)=>setForm(f=>{
    const s=[...f.schedule];s[i]={...s[i],[k]:k==="spots"?Number(v)||0:v};return{...f,schedule:s};
  });

  const addExtraScheduleRow=(targetMonth?:string)=>setForm(f=>{
    const monthKey=targetMonth||f.campaignMonth||"";
    const {start,end}=monthKey?getMonthBounds(monthKey):(f.start&&f.end?{start:f.start,end:f.end}:{start:"",end:""});
    const days=start&&end?buildScheduleDays(start,end,[],Number(f.rate)||0):[];
    return{...f,extraScheduleRows:[...(f.extraScheduleRows||[]),{id:`row-${Date.now()}`,campaignMonth:monthKey,timeSlot:"",programme:"",materialDuration:f.materialDuration||"",materialTitle:f.materialTitle||"",rate:Number(f.rate)||0,schedule:days}]};
  });
  const setExtraRowMonth=(rowId:string,monthKey:string)=>setForm(f=>({
    ...f,extraScheduleRows:(f.extraScheduleRows||[]).map(r=>{
      if(r.id!==rowId)return r;
      const {start,end}=getMonthBounds(monthKey);
      const days=buildScheduleDays(start,end,[],Number(r.rate)||0);
      return{...r,campaignMonth:monthKey,schedule:days};
    })
  }));

  const removeExtraScheduleRow=(id)=>setForm(f=>({...f,extraScheduleRows:(f.extraScheduleRows||[]).filter(r=>r.id!==id)}));

  const updateExtraRowField=(id,field,value)=>setForm(f=>({...f,extraScheduleRows:(f.extraScheduleRows||[]).map(r=>{
    if(r.id!==id)return r;
    const next={...r,[field]:value};
    if(["rate","timeSlot","programme","materialDuration","materialTitle"].includes(field)){
      next.schedule=(r.schedule||[]).map(s=>({
        ...s,
        [field]:field==="rate"?readRoNumber(value,0):value,
      }));
    }
    return next;
  })}));

  const setExtraRowSpot=(rowId,date,spots)=>setForm(f=>({
    ...f,
    extraScheduleRows:(f.extraScheduleRows||[]).map(r=>r.id!==rowId?r:{
      ...r,schedule:r.schedule.map(s=>s.date===date?{...s,spots:Math.max(0,Number(spots)||0)}:s)
    })
  }));

  const totals=calcRoTotals(form,settings?.whtRate??5);
  const monthInfo=useMemo(()=>{
    if(!form.campaignMonth) return null;
    const [year,month]=form.campaignMonth.split("-").map(Number);
    if(!year||!month) return null;
    const firstDay=new Date(year,month-1,1).getDay();
    const daysInMonth=new Date(year,month,0).getDate();
    const leading=Array.from({length:firstDay},(_,i)=>({key:`blank-start-${i}`,empty:true}));
    const dates=Array.from({length:daysInMonth},(_,i)=>{
      const day=i+1;
      const date=`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
      return {key:date,date,day,entry:form.schedule.find(s=>s.date===date)};
    });
    const trailingCount=(7-((leading.length+dates.length)%7))%7;
    const trailing=Array.from({length:trailingCount},(_,i)=>({key:`blank-end-${i}`,empty:true}));
    return {label:new Date(`${form.campaignMonth}-01T12:00:00`).toLocaleDateString("en-NG",{month:"long",year:"numeric"}),cells:[...leading,...dates,...trailing]};
  },[form.campaignMonth,form.schedule]);

  const validateStep=(s:number)=>{
    const e:Record<string,string>={};
    if(s===1){
      if(!form.client.trim())e.client="Required";
      if(!form.vendor.trim())e.vendor="Required";
      if(!form.campaign.trim())e.campaign="Required";
    }
    if(s===2){
      if(!form.campaignMonth)e.campaignMonth="Required";
    }
    if(s===3){
      if(!form.rate&&form.rate!==0)e.rate="Required";
      else if(Number(form.rate)<0)e.rate="Must be 0 or more";
      if(Number(form.volumeDiscount)<0)e.volumeDiscount="Must be 0 or more";
      if(Number(form.agencyCommission)<0)e.agencyCommission="Must be 0 or more";
    }
    setErrs(e);return Object.keys(e).length===0;
  };

  const handleNext=()=>{if(validateStep(step))setStep(s=>s+1);};

  const handleSave=()=>{
    if(!validateStep(3))return;
    if(roDraftIdRef.current)removeDraft(RO_DRAFTS_KEY,roDraftIdRef.current);
    const normalizedForm={
      ...form,
      rate:readRoNumber(form.rate,0),
      materialDuration:normalizeRoMaterialDuration(form.materialDuration),
      schedule:normalizeRoScheduleEntries(form.schedule||[],form,form),
      extraScheduleRows:(form.extraScheduleRows||[]).map((row:any,index:number)=>normalizeRoScheduleRow(row,form,`row-${index+2}`)),
    };
    onSave(normalizedForm);
  };

  const vendorList=(clients||[]).filter(c=>c.type==="Vendor").map(c=>c.name).sort();
  const brandList=[...new Set((clients||[]).filter(c=>c.type==="Agency").flatMap(c=>(c.brands||[]).map((b:any)=>b.name)))].sort();

  const totalSpots=sumRoScheduleSpots(form);
  const activeDays=countRoActiveScheduleDays(form);

  const STEPS=[{n:1,label:"Order Details"},{n:2,label:"Schedule"},{n:3,label:"Rates & Review"}];

  return(
    <div style={{display:"flex",flexDirection:"column",gap:0}}>

      {/* ── Step indicator ── */}
      <div style={{display:"flex",alignItems:"flex-start",marginBottom:20}}>
        {STEPS.map((s,i)=>{
          const done=step>s.n;
          const active=step===s.n;
          return(
            <Fragment key={s.n}>
              {i>0&&<div style={{flex:1,height:2,marginTop:13,background:done?"var(--brand)":"var(--border-c)",transition:"background .3s"}}/>}
              <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:4,cursor:done?"pointer":"default",minWidth:0}}
                onClick={done?()=>{setErrs({});setStep(s.n);}:undefined}>
                <div style={{width:26,height:26,borderRadius:"50%",display:"flex",alignItems:"center",justifyContent:"center",
                  fontSize:11,fontWeight:800,flexShrink:0,
                  background:done||active?"var(--brand)":"var(--bg3)",
                  color:done||active?"#fff":"var(--text3)",
                  boxShadow:active?"0 0 0 3px var(--brand)22":undefined,
                  transition:"all .2s"}}>
                  {done?"✓":s.n}
                </div>
                <span style={{fontSize:10,fontWeight:active?700:500,color:active?"var(--brand)":done?"var(--text2)":"var(--text3)",whiteSpace:"nowrap"}}>{s.label}</span>
              </div>
            </Fragment>
          );
        })}
      </div>

      {/* ── Step 1: Order Details ── */}
      {step===1&&(
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"12px 16px",marginBottom:8}}>
          <FF id="ro-client" label="Brand" required err={errs.client}>
            <input id="ro-client" className={`form-input ${errs.client?"error":""}`} list="ro-client-list" value={form.client} onChange={e=>set("client",e.target.value)} placeholder="Select or type brand"/>
            <datalist id="ro-client-list">{brandList.map(c=><option key={c} value={c}/>)}</datalist>
          </FF>
          <FF id="ro-vendor" label="Vendor / Station" required err={errs.vendor}>
            <input id="ro-vendor" className={`form-input ${errs.vendor?"error":""}`} list="ro-vendor-list" value={form.vendor} onChange={e=>set("vendor",e.target.value)} placeholder="Select or type vendor"/>
            <datalist id="ro-vendor-list">{vendorList.map(v=><option key={v} value={v}/>)}</datalist>
          </FF>
          <FF id="ro-campaign" label="Campaign" required err={errs.campaign} style={{gridColumn:"1/-1"}}>
            <input id="ro-campaign" className={`form-input ${errs.campaign?"error":""}`} value={form.campaign} onChange={e=>set("campaign",e.target.value)} placeholder="Campaign name"/>
          </FF>
          <FF id="ro-mpo" label="MPO Ref (optional)">
            <select id="ro-mpo" className="form-input" value={form.mpoId} onChange={e=>set("mpoId",e.target.value)}>
              <option value="">None</option>
              {mpos.map(m=><option key={m.id} value={m.id}>{shortId(m.id)} — {m.campaign} — {campaignMonth(m.start)}</option>)}
            </select>
          </FF>
          <FF id="ro-channel" label="Channel">
            <select id="ro-channel" className="form-input" value={form.channel} onChange={e=>set("channel",e.target.value)}>
              {["TV","Radio","Print","Digital","OOH","Cinema"].map(c=><option key={c}>{c}</option>)}
            </select>
          </FF>
          <FF id="ro-status" label="Status">
            <select id="ro-status" className="form-input" value={form.status} onChange={e=>set("status",e.target.value)}>
              {["draft","sent","confirmed","executed"].map(s=><option key={s}>{s}</option>)}
            </select>
          </FF>
          <FF id="ro-currency" label="Currency">
            <select id="ro-currency" className="form-input" value={form.currency} onChange={e=>set("currency",e.target.value)}>
              {Object.keys(CURRENCIES).map(c=><option key={c}>{c}</option>)}
            </select>
          </FF>
        </div>
      )}

      {/* ── Step 2: Schedule ── */}
      {step===2&&(
        <div style={{marginBottom:8}}>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"12px 16px",marginBottom:12}}>
            <FF id="ro-month" label="Campaign Month" required err={errs.campaignMonth}>
              <input id="ro-month" className={`form-input ${errs.campaignMonth?"error":""}`} type="month" value={form.campaignMonth} onChange={e=>onCampaignMonthChange(e.target.value)}/>
            </FF>
            <FF id="ro-timeslot" label="Time Slot">
              <input id="ro-timeslot" className="form-input" placeholder="e.g. 07:00–08:00" value={form.timeSlot} onChange={e=>applyTimeSlotToSchedule(e.target.value)}/>
            </FF>
            <FF id="ro-programme" label="Programme">
              <input id="ro-programme" className="form-input" placeholder="e.g. Good Morning Nigeria" value={form.programme} onChange={e=>set("programme",e.target.value)}/>
            </FF>
            <FF id="ro-material" label="Material Title / Specification">
              <input id="ro-material" className="form-input" placeholder="e.g. Thematic, Product Launch" value={form.materialTitle} onChange={e=>set("materialTitle",e.target.value)}/>
            </FF>
            <FF id="ro-duration" label="Material Duration">
              <select id="ro-duration" className="form-input" value={form.materialDuration||""} onChange={e=>set("materialDuration",e.target.value)}>
                <option value="">Select duration…</option>
                {RO_MATERIAL_DURATION_OPTIONS.map(d=><option key={d}>{d}</option>)}
              </select>
            </FF>
            <FF id="ro-rate-s2" label={`Rate per Spot (${sym})`} required err={errs.rate}>
              <input id="ro-rate-s2" className={`form-input ${errs.rate?"error":""}`} type="number" min="0" step="any" value={form.rate||""} onChange={e=>applyRateToSchedule(e.target.value)} placeholder="Enter rate"/>
            </FF>
          </div>

          {!form.campaignMonth&&(
            <div style={{padding:"20px 16px",background:"var(--bg3)",borderRadius:10,fontSize:12,color:"var(--text3)",textAlign:"center"}}>
              Select a campaign month above to load the scheduling calendar.
            </div>
          )}

          {monthInfo&&form.schedule.length>0&&(
            <div>
              {/* Calendar header */}
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                <div>
                  <div style={{fontSize:13,fontWeight:700,color:"var(--text)"}}>{monthInfo.label}</div>
                  <div style={{fontSize:11,color:"var(--text3)",marginTop:1}}>
                    {activeDays} day{activeDays!==1?"s":""} selected · {totalSpots} total spot{totalSpots!==1?"s":""}
                  </div>
                </div>
                <div style={{display:"flex",gap:6}}>
                  <button type="button" className="btn btn-sm" onClick={()=>applyQuickScheduleAction("all")}>Select All</button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={()=>applyQuickScheduleAction("clear")}>Clear</button>
                </div>
              </div>

              {/* Calendar grid — overflow:hidden keeps cells inside the container */}
              <div style={{background:"var(--bg2)",border:"1px solid var(--border-c)",borderRadius:12,padding:10,overflow:"hidden"}}>
                {/* DOW headers */}
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",marginBottom:4}}>
                  {["SUN","MON","TUE","WED","THU","FRI","SAT"].map(d=>(
                    <div key={d} style={{textAlign:"center",fontSize:8,fontWeight:700,letterSpacing:".05em",color:"var(--text3)",paddingBottom:5,textTransform:"uppercase"}}>{d}</div>
                  ))}
                </div>
                {/* Day cells */}
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",gap:3}}>
                  {monthInfo.cells.map((cell)=>{
                    if(cell.empty) return <div key={cell.key}/>;
                    const rowIndex=form.schedule.findIndex(s=>s.date===cell.date);
                    const spots=Number(cell.entry?.spots)||0;
                    const isActive=spots>0;
                    return(
                      <div key={cell.key}
                        onClick={()=>setScheduleRow(rowIndex,"spots",spots+1)}
                        style={{
                          display:"flex",flexDirection:"column",alignItems:"center",
                          padding:"5px 2px 4px",borderRadius:7,cursor:"pointer",
                          border:isActive?"2px solid var(--brand)":"1px solid var(--border-c)",
                          background:isActive?"#eef3ff":"var(--bg1)",
                          boxShadow:isActive?"0 2px 8px rgba(var(--brand-rgb,83,74,183),.18)":undefined,
                          gap:2,overflow:"hidden",minWidth:0,
                          transform:isActive?"scale(1.04)":"scale(1)",
                          transition:"border-color .15s,background .15s,box-shadow .15s,transform .15s",
                        }}>
                        <span style={{fontSize:13,fontWeight:800,lineHeight:1,color:isActive?"var(--brand)":"var(--text)"}}>{cell.day}</span>
                        <span style={{fontSize:7,fontWeight:600,letterSpacing:".03em",color:"var(--text3)",textTransform:"uppercase"}}>
                          {["SU","M","T","W","TH","FR","SA"][new Date(`${cell.date}T12:00:00`).getDay()]}
                        </span>
                        {/* Stepper */}
                        <div style={{display:"flex",alignItems:"center",gap:2,marginTop:2,width:"100%",justifyContent:"center"}}>
                          <button type="button" disabled={spots===0}
                            onClick={e=>{e.stopPropagation();setScheduleRow(rowIndex,"spots",Math.max(0,spots-1));}}
                            style={{width:16,height:16,borderRadius:4,border:"none",cursor:spots===0?"default":"pointer",
                              background:spots>0?"var(--brand)":"var(--border-c)",color:"#fff",
                              fontWeight:900,fontSize:12,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center",
                              flexShrink:0,opacity:spots===0?.3:1,transition:"background .12s,opacity .12s",padding:0}}>−</button>
                          <span style={{fontSize:11,fontWeight:800,minWidth:12,textAlign:"center",color:isActive?"var(--brand)":"var(--text3)",lineHeight:1}}>{spots}</span>
                          <button type="button"
                            onClick={e=>{e.stopPropagation();setScheduleRow(rowIndex,"spots",spots+1);}}
                            style={{width:16,height:16,borderRadius:4,border:"none",cursor:"pointer",
                              background:"var(--brand)",color:"#fff",
                              fontWeight:900,fontSize:12,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center",
                              flexShrink:0,transition:"background .12s",padding:0}}>+</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <div style={{marginTop:7,fontSize:11,color:"var(--text3)"}}>Click a day to add a spot · use <b>+</b> / <b>−</b> for finer control · days at 0 are excluded from the RO.</div>
            </div>
          )}

          {/* ── Extra schedule rows ── */}
          {(form.extraScheduleRows||[]).map((row,rowIdx)=>{
            const rowSpots=row.schedule.reduce((a,s)=>a+Number(s.spots||0),0);
            const rowActiveDays=row.schedule.filter(s=>Number(s.spots)>0).length;
            // Per-row month info — uses row.campaignMonth if set, falls back to primary
            const rowMonthKey=row.campaignMonth||form.campaignMonth||"";
            const rowMonthInfo=(()=>{
              if(!rowMonthKey)return null;
              const [ry,rm]=rowMonthKey.split("-").map(Number);
              if(!ry||!rm)return null;
              const firstDay=new Date(ry,rm-1,1).getDay();
              const dim=new Date(ry,rm,0).getDate();
              const leading=Array.from({length:firstDay},(_,i)=>({key:`blank-s-${i}`,empty:true}));
              const dates=Array.from({length:dim},(_,i)=>{const d=i+1;const date=`${ry}-${String(rm).padStart(2,"0")}-${String(d).padStart(2,"0")}`;return{key:date,date,day:d};});
              const trailCount=(7-((leading.length+dates.length)%7))%7;
              const trailing=Array.from({length:trailCount},(_,i)=>({key:`blank-e-${i}`,empty:true}));
              return{label:new Date(`${rowMonthKey}-01T12:00:00`).toLocaleDateString("en-NG",{month:"long",year:"numeric"}),cells:[...leading,...dates,...trailing]};
            })();
            return(
              <div key={row.id} style={{marginTop:16,border:"1.5px dashed var(--brand)",borderRadius:12,padding:14,position:"relative"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    <div style={{fontSize:12,fontWeight:700,color:"var(--brand)"}}>Schedule Row {rowIdx+2}</div>
                    <input type="month" className="form-input" style={{fontSize:12,padding:"2px 8px",width:"auto"}} value={row.campaignMonth||""} onChange={e=>setExtraRowMonth(row.id,e.target.value)} title="Campaign month for this row"/>
                  </div>
                  <button type="button" className="btn btn-sm btn-ghost" style={{color:"#A32D2D",fontSize:11}} onClick={()=>removeExtraScheduleRow(row.id)}>✕ Remove Row</button>
                </div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"10px 16px",marginBottom:12}}>
                  <FF id={`extra-timeslot-${row.id}`} label="Time Slot">
                    <input id={`extra-timeslot-${row.id}`} className="form-input" placeholder="e.g. 18:00–19:00" value={row.timeSlot} onChange={e=>updateExtraRowField(row.id,"timeSlot",e.target.value)}/>
                  </FF>
                  <FF id={`extra-programme-${row.id}`} label="Programme">
                    <input id={`extra-programme-${row.id}`} className="form-input" placeholder="e.g. Evening News" value={row.programme} onChange={e=>updateExtraRowField(row.id,"programme",e.target.value)}/>
                  </FF>
                  <FF id={`extra-duration-${row.id}`} label="Material Duration">
                    <select id={`extra-duration-${row.id}`} className="form-input" value={row.materialDuration||""} onChange={e=>updateExtraRowField(row.id,"materialDuration",e.target.value)}>
                      <option value="">Select duration…</option>
                      {RO_MATERIAL_DURATION_OPTIONS.map(d=><option key={d}>{d}</option>)}
                    </select>
                  </FF>
                  <FF id={`extra-rate-${row.id}`} label={`Rate per Spot (${sym})`}>
                    <input id={`extra-rate-${row.id}`} className="form-input" type="number" min="0" step="any" placeholder="Enter rate" value={row.rate||""} onChange={e=>updateExtraRowField(row.id,"rate",e.target.value)}/>
                  </FF>
                  <FF id={`extra-mattitle-${row.id}`} label="Material Title / Specification" style={{gridColumn:"1/-1"}}>
                    <input id={`extra-mattitle-${row.id}`} className="form-input" placeholder="e.g. Thematic, Product Launch" value={row.materialTitle||""} onChange={e=>updateExtraRowField(row.id,"materialTitle",e.target.value)}/>
                  </FF>
                </div>
                {rowMonthInfo&&row.schedule.length>0&&(
                  <div>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                      <div style={{fontSize:11,color:"var(--text3)"}}><b>{rowMonthInfo.label}</b> · {rowActiveDays} day{rowActiveDays!==1?"s":""} · {rowSpots} spot{rowSpots!==1?"s":""}</div>
                      <div style={{display:"flex",gap:6}}>
                        <button type="button" className="btn btn-sm" style={{fontSize:11}} onClick={()=>setForm(f=>({...f,extraScheduleRows:(f.extraScheduleRows||[]).map(r=>r.id!==row.id?r:{...r,schedule:r.schedule.map(s=>({...s,spots:1}))})}))}>Select All</button>
                        <button type="button" className="btn btn-sm btn-ghost" style={{fontSize:11}} onClick={()=>setForm(f=>({...f,extraScheduleRows:(f.extraScheduleRows||[]).map(r=>r.id!==row.id?r:{...r,schedule:r.schedule.map(s=>({...s,spots:0}))})}))}>Clear</button>
                      </div>
                    </div>
                    <div style={{background:"var(--bg2)",border:"1px solid var(--border-c)",borderRadius:12,padding:10,overflow:"hidden"}}>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",marginBottom:4}}>
                        {["SUN","MON","TUE","WED","THU","FRI","SAT"].map(d=>(
                          <div key={d} style={{textAlign:"center",fontSize:8,fontWeight:700,letterSpacing:".05em",color:"var(--text3)",paddingBottom:5,textTransform:"uppercase"}}>{d}</div>
                        ))}
                      </div>
                      <div style={{display:"grid",gridTemplateColumns:"repeat(7,minmax(0,1fr))",gap:3}}>
                        {rowMonthInfo.cells.map((cell)=>{
                          if(cell.empty) return <div key={cell.key}/>;
                          const entry=row.schedule.find(s=>s.date===cell.date);
                          const spots=Number(entry?.spots)||0;
                          const isActive=spots>0;
                          return(
                            <div key={cell.key}
                              onClick={()=>setExtraRowSpot(row.id,cell.date,spots+1)}
                              style={{display:"flex",flexDirection:"column",alignItems:"center",padding:"5px 2px 4px",borderRadius:7,cursor:"pointer",border:isActive?"2px solid var(--brand)":"1px solid var(--border-c)",background:isActive?"#eef3ff":"var(--bg1)",boxShadow:isActive?"0 2px 8px rgba(83,74,183,.18)":undefined,gap:2,overflow:"hidden",minWidth:0,transform:isActive?"scale(1.04)":"scale(1)",transition:"border-color .15s,background .15s,box-shadow .15s,transform .15s"}}>
                              <span style={{fontSize:13,fontWeight:800,lineHeight:1,color:isActive?"var(--brand)":"var(--text)"}}>{cell.day}</span>
                              <span style={{fontSize:7,fontWeight:600,letterSpacing:".03em",color:"var(--text3)",textTransform:"uppercase"}}>{["SU","M","T","W","TH","FR","SA"][new Date(`${cell.date}T12:00:00`).getDay()]}</span>
                              <div style={{display:"flex",alignItems:"center",gap:2,marginTop:2,width:"100%",justifyContent:"center"}}>
                                <button type="button" disabled={spots===0} onClick={e=>{e.stopPropagation();setExtraRowSpot(row.id,cell.date,spots-1);}} style={{width:16,height:16,borderRadius:4,border:"none",cursor:spots===0?"default":"pointer",background:spots>0?"var(--brand)":"var(--border-c)",color:"#fff",fontWeight:900,fontSize:12,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,opacity:spots===0?.3:1,transition:"background .12s,opacity .12s",padding:0}}>−</button>
                                <span style={{fontSize:11,fontWeight:800,minWidth:12,textAlign:"center",color:isActive?"var(--brand)":"var(--text3)",lineHeight:1}}>{spots}</span>
                                <button type="button" onClick={e=>{e.stopPropagation();setExtraRowSpot(row.id,cell.date,spots+1);}} style={{width:16,height:16,borderRadius:4,border:"none",cursor:"pointer",background:"var(--brand)",color:"#fff",fontWeight:900,fontSize:12,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,transition:"background .12s",padding:0}}>+</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
                {!form.campaignMonth&&<div style={{fontSize:11,color:"var(--text3)",textAlign:"center",padding:"12px 0"}}>Select a campaign month above to enable this row's calendar.</div>}
              </div>
            );
          })}

          {/* Add Another Schedule Row / month range adder */}
          {form.campaignMonth&&(
            <div style={{marginTop:12,display:"flex",flexDirection:"column",gap:8}}>
              <button type="button" className="btn btn-ghost" style={{width:"100%",borderStyle:"dashed",fontSize:12,color:"var(--brand)",borderColor:"var(--brand)"}} onClick={()=>addExtraScheduleRow()}>
                + Add Another Schedule Row
              </button>
              <div style={{display:"flex",gap:6,alignItems:"center"}}>
                <span style={{fontSize:11,color:"var(--text3)",whiteSpace:"nowrap"}}>Add months through:</span>
                <input type="month" className="form-input" style={{flex:1,fontSize:12,padding:"4px 8px"}} value={roRangeTo} min={form.campaignMonth} onChange={e=>setRoRangeTo(e.target.value)} placeholder="end month"/>
                <button type="button" className="btn btn-sm btn-primary" disabled={!roRangeTo||roRangeTo<=form.campaignMonth} onClick={()=>{
                  const [sy,sm]=form.campaignMonth.split("-").map(Number);
                  const [ey,em]=roRangeTo.split("-").map(Number);
                  let y=sy,m=sm+1;
                  while(y<ey||(y===ey&&m<=em)){
                    addExtraScheduleRow(`${y}-${String(m).padStart(2,"0")}`);
                    m++;if(m>12){m=1;y++;}
                  }
                  setRoRangeTo("");
                }}>Generate</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Step 3: Rates & Review ── */}
      {step===3&&(
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:20,marginBottom:8,alignItems:"start"}}>
          {/* Left: fields */}
          <div style={{display:"flex",flexDirection:"column",gap:12}}>
            <FF id="ro-volume-discount" label="Volume Discount (%)" err={errs.volumeDiscount}>
              <input id="ro-volume-discount" className="form-input" type="number" min="0" value={form.volumeDiscount||""} onChange={e=>set("volumeDiscount",Number(e.target.value)||0)} placeholder="0"/>
            </FF>
            <FF id="ro-agency-commission" label="Agency Commission (%)" err={errs.agencyCommission}>
              <input id="ro-agency-commission" className="form-input" type="number" min="0" value={form.agencyCommission||""} onChange={e=>set("agencyCommission",Number(e.target.value)||0)} placeholder="0"/>
            </FF>
          </div>

          {/* Right: live costing summary */}
          <div style={{background:"var(--bg3)",borderRadius:12,padding:16,border:"1px solid var(--border-c)",position:"sticky",top:0}}>
            <div style={{fontSize:10,fontWeight:700,letterSpacing:".1em",textTransform:"uppercase",color:"var(--text3)",marginBottom:12}}>Costing Summary</div>
            {([
              {label:`Gross Total (${totalSpots} spot${totalSpots!==1?"s":""})`,val:fa(totals.gross),sep:false},
              {label:`Volume Discount (${totals.volumeDiscountPct}%)`,val:`− ${fa(totals.volumeDiscountAmount)}`,red:true},
              {label:`Agency Commission (${totals.agencyCommissionPct}%)`,val:`− ${fa(totals.agencyCommissionAmount)}`,red:true},
              {label:"Net Total",val:fa(totals.netTotal),bold:true,sep:true},
              ...(totals.whtPct>0?[{label:`WHT (${totals.whtPct}%)`,val:`− ${fa(totals.whtAmount)}`,red:true}]:[]),
              {label:"Amount Payable",val:fa(totals.amountPayable),payable:true,sep:true},
            ] as any[]).map((row,i)=>(
              <div key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 0",borderTop:i>0?"1px solid var(--border-c)":undefined,marginTop:row.sep?4:0,paddingTop:row.sep?8:6}}>
                <span style={{fontSize:11,color:row.payable?"var(--text)":"var(--text2)",fontWeight:row.bold||row.payable?700:400}}>{row.label}</span>
                <span style={{fontSize:row.payable?14:11,fontWeight:row.bold||row.payable?800:600,color:row.red?"#A32D2D":row.payable?"var(--brand)":"var(--text)"}}>{row.val}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Navigation ── */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",paddingTop:14,borderTop:"1px solid var(--border-c)",marginTop:8}}>
        <div style={{display:"flex",flexDirection:"column",alignItems:"flex-start",gap:2}}>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          {!initial&&draftSavedAt&&<span style={{fontSize:10,color:"var(--text3)"}}>Draft saved {draftSavedAt.toLocaleTimeString("en-NG",{hour:"2-digit",minute:"2-digit"})}</span>}
        </div>
        <div style={{display:"flex",gap:8}}>
          {step>1&&<button className="btn btn-ghost" onClick={()=>{setErrs({});setStep(s=>s-1);}}>← Back</button>}
          {step<3&&<button className="btn btn-primary" onClick={handleNext}>Continue →</button>}
          {step===3&&<button className="btn btn-primary" onClick={handleSave}>Save RO</button>}
        </div>
      </div>
    </div>
  );
}

// ── RO status badge ───────────────────────────────────────────────────────────
const RO_STATUS_COLOR={draft:"#888",sent:"#854F0B",confirmed:"#3B6D11",executed:"#185FA5"};
const RO_STATUS_BG={draft:"#f0f0f0",sent:"#FAEEDA",confirmed:"#EAF3DE",executed:"#E6F1FB"};
const RO_STATUS_OPTIONS=["draft","sent","confirmed","executed"];

const CalendarPage = React.memo(function CalendarPage({mpos,ros,settings}){
  const now=new Date();
  const [vy,setVy]=useState(now.getFullYear());const [vm,setVm]=useState(now.getMonth());
  const [mode,setMode]=useState("month");
  const [sel,setSel]=useState(null);
  const [selRo,setSelRo]=useState(null);
  const [selectedMonths,setSelectedMonths]=useState<Set<string>>(new Set());
  const [filterOpen,setFilterOpen]=useState(false);
  const [filterYear,setFilterYear]=useState(now.getFullYear());
  const MONTHS=["January","February","March","April","May","June","July","August","September","October","November","December"];
  const MONTHS_SHORT=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const DAYS=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const toggleMonth=(mk:string)=>setSelectedMonths(prev=>{const n=new Set(prev);n.has(mk)?n.delete(mk):n.add(mk);return n;});
  const clearMonths=()=>setSelectedMonths(new Set());

  const fd=new Date(vy,vm,1).getDay(),dim=new Date(vy,vm+1,0).getDate(),pmd=new Date(vy,vm,0).getDate();
  const cells=[];
  for(let i=fd-1;i>=0;i--) cells.push({day:pmd-i,other:true,date:null});
  for(let d=1;d<=dim;d++){const ds=`${vy}-${String(vm+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;cells.push({day:d,other:false,date:ds,isToday:ds===todayStr});}
  while(cells.length%7!==0) cells.push({day:cells.length-dim-fd+1,other:true,date:null});

  const evtsFor=date=>[
    ...((mpos||[]).filter(m=>m.start<=date&&m.end>=date).map(m=>({...m,_type:"mpo"}))),
    ...((ros||[]).filter(r=>r.start&&r.end&&r.start<=date&&r.end>=date).map(r=>({...r,_type:"ro"}))),
  ];

  // ── Timeline range — multi-month aware ──────────────────────────────────
  const sortedSel=[...selectedMonths].sort();
  const ts2=sortedSel.length>0?`${sortedSel[0]}-01`:`${vy}-${String(vm+1).padStart(2,"0")}-01`;
  const lastSelMo=sortedSel.length>0?sortedSel[sortedSel.length-1]:`${vy}-${String(vm+1).padStart(2,"0")}`;
  const [_ley,_lem]=lastSelMo.split("-").map(Number);
  const te2=`${_ley}-${String(_lem).padStart(2,"0")}-${String(new Date(_ley,_lem,0).getDate()).padStart(2,"0")}`;
  const totalRangeDays=Math.max(1,(new Date(te2).getTime()-new Date(ts2).getTime())/864e5+1);
  const tmItems=[
    ...(mpos||[]).filter(m=>m.end>=ts2&&m.start<=te2).map(m=>({...m,_type:"mpo"})),
    ...(ros||[]).filter(r=>r.start&&r.end&&r.end>=ts2&&r.start<=te2).map(r=>({...r,_type:"ro"})),
  ];
  const dayPct=d=>Math.max(0,Math.min(100,(new Date(d).getTime()-new Date(ts2).getTime())/864e5/totalRangeDays*100));
  const bLeft=m=>dayPct(m.start>ts2?m.start:ts2)+"%";
  const bWidth=m=>{const s=m.start<ts2?ts2:m.start,e=m.end>te2?te2:m.end,days=(new Date(e).getTime()-new Date(s).getTime())/864e5+1;return Math.max(0.5,days/totalRangeDays*100)+"%";};
  const prev=()=>{if(vm===0){setVm(11);setVy(y=>y-1);}else setVm(m=>m-1);};
  const next=()=>{if(vm===11){setVm(0);setVy(y=>y+1);}else setVm(m=>m+1);};

  return(
    <div onClick={()=>filterOpen&&setFilterOpen(false)}>
      {sel&&(
        <Modal title="Details" onClose={()=>setSel(null)}>
          {[["ID",sel.id],["Client",sel.client],["Campaign",sel.campaign],["Vendor",sel.vendor],["Amount",sel._type==="mpo"?fmt(sel.amount)+" "+(sel.currency||"NGN"):"—"],["Period",`${sel.start} → ${sel.end}`],["Status",sel.status],["Channel",sel.channel||"—"]].map(([k,v])=>(
            <div key={k} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:"1px solid var(--border-c)",fontSize:13}}><span style={{color:"var(--text2)"}}>{k}</span><span style={{fontWeight:500}}>{v}</span></div>
          ))}
          {sel._type==="ro"&&(
            <div style={{display:"flex",gap:8,marginTop:14}}>
              <button className="btn btn-primary btn-sm" onClick={()=>printROCalendarLegacy(sel,settings||{})}>↓ PDF</button>
              <button className="btn btn-sm btn-ghost" onClick={()=>exportROExcel(sel,settings||{})}>↓ Excel</button>
            </div>
          )}
        </Modal>
      )}

      {/* ── Main Calendar Card ── */}
      <div className="card">
        <div className="card-header" style={{flexWrap:"wrap",gap:8}}>
          <div style={{display:"flex",alignItems:"center",gap:12,flex:1,minWidth:200}}>
            <button className="btn btn-sm" onClick={prev}>‹</button>
            <span style={{fontWeight:600,fontSize:15,flex:1,textAlign:"center"}}>{MONTHS[vm]} {vy}</span>
            <button className="btn btn-sm" onClick={next}>›</button>
            <button className="btn btn-sm btn-ghost" onClick={()=>{setVy(now.getFullYear());setVm(now.getMonth());}}>Today</button>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            {/* Multi-month filter chips */}
            {sortedSel.length>0&&sortedSel.map(mk=>{
              const [y,m]=mk.split("-").map(Number);
              return(
                <span key={mk} style={{display:"inline-flex",alignItems:"center",gap:4,background:"var(--brand)",color:"#fff",borderRadius:20,padding:"2px 10px",fontSize:11,fontWeight:600}}>
                  {MONTHS_SHORT[m-1]} {y}
                  <button type="button" onClick={()=>toggleMonth(mk)} style={{background:"none",border:"none",color:"#fff",cursor:"pointer",fontSize:13,lineHeight:1,padding:0,marginLeft:2}}>×</button>
                </span>
              );
            })}
            {sortedSel.length>0&&<button className="btn btn-sm btn-ghost" style={{fontSize:11}} onClick={clearMonths}>Clear all</button>}
            {/* Month picker toggle */}
            <div style={{position:"relative"}}>
              <button className={`btn btn-sm ${filterOpen?"btn-primary":""}`} onClick={()=>setFilterOpen(o=>!o)}>
                {sortedSel.length>0?`${sortedSel.length} month${sortedSel.length>1?"s":""} selected`:"Filter months"} ▾
              </button>
              {filterOpen&&(
                <div style={{position:"absolute",right:0,top:"calc(100% + 6px)",zIndex:200,background:"var(--bg1)",border:"1px solid var(--border-c)",borderRadius:14,boxShadow:"0 8px 32px rgba(0,0,0,.18)",padding:14,width:280}} onClick={e=>e.stopPropagation()}>
                  {/* Year nav */}
                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
                    <button className="btn btn-sm btn-ghost" onClick={()=>setFilterYear(y=>y-1)}>‹</button>
                    <span style={{fontWeight:700,fontSize:13}}>{filterYear}</span>
                    <button className="btn btn-sm btn-ghost" onClick={()=>setFilterYear(y=>y+1)}>›</button>
                  </div>
                  {/* Month grid */}
                  <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:6}}>
                    {MONTHS_SHORT.map((mo,i)=>{
                      const mk=`${filterYear}-${String(i+1).padStart(2,"0")}`;
                      const active=selectedMonths.has(mk);
                      return(
                        <button key={mo} type="button" onClick={()=>toggleMonth(mk)}
                          style={{padding:"6px 4px",borderRadius:8,border:active?"2px solid var(--brand)":"1.5px solid var(--border-c)",background:active?"var(--brand)":"var(--bg2)",color:active?"#fff":"var(--text)",fontWeight:active?700:400,fontSize:12,cursor:"pointer",transition:"all .12s"}}>
                          {mo}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{display:"flex",justifyContent:"flex-end",marginTop:10}}>
                    <button className="btn btn-sm btn-ghost" style={{fontSize:11}} onClick={()=>{setFilterOpen(false);}}>Done</button>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="tabs" style={{marginBottom:0,width:"100%"}}>
            <button className={`tab ${mode==="month"?"active":""}`} onClick={()=>setMode("month")}>Month</button>
            <button className={`tab ${mode==="timeline"?"active":""}`} onClick={()=>setMode("timeline")}>Timeline</button>
          </div>
        </div>

        {/* ── Month view ── */}
        {mode==="month"&&(
          <>
            <div className="cal-grid">{DAYS.map(d=><div key={d} className="cal-header-cell">{d}</div>)}</div>
            <div className="cal-grid" style={{marginTop:4}}>
              {cells.map((c,i)=>{
                const evts=c.date?evtsFor(c.date):[];
                return(
                  <div key={i} className={`cal-cell ${c.other?"other-month":""} ${c.isToday?"today":""}`}>
                    <div className="cal-day-num"><span className={c.isToday?"today-num":""}>{c.day}</span></div>
                    {evts.slice(0,2).map(ev=>{
                      const bg=ev._type==="ro"?(RO_STATUS_COLOR[ev.status]||"#3B6D11"):(CH_COLORS[ev.channel]||"#534AB7");
                      const label=ev._type==="ro"?`[RO] ${ev.campaign.substring(0,10)}`:ev.campaign.substring(0,12);
                      return(
                        <div key={ev.id} className="cal-event" style={{background:bg,color:"#fff",opacity:ev._type==="ro"?0.92:1}}
                          onClick={()=>setSel(ev)}>{label}</div>
                      );
                    })}
                    {evts.length>2&&<div style={{fontSize:9,color:"var(--text3)"}}>+{evts.length-2}</div>}
                  </div>
                );
              })}
            </div>
            {/* Legend */}
            <div style={{display:"flex",gap:12,marginTop:10,padding:"0 4px",flexWrap:"wrap"}}>
              {Object.entries(CH_COLORS).map(([ch,c])=><div key={ch} style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:"var(--text2)"}}><div style={{width:8,height:8,borderRadius:2,background:c}}/>{ch}</div>)}
              <div style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:"var(--text2)"}}><div style={{width:8,height:8,borderRadius:2,background:"#3B6D11"}}/>[RO]</div>
            </div>
          </>
        )}

        {/* ── Timeline view ── */}
        {mode==="timeline"&&(
          <div>
            <div style={{display:"flex",marginBottom:8,paddingLeft:132}}>{[1,8,15,22,29].filter(d=>d<=dim).map(d=><div key={d} style={{flex:1,fontSize:9,color:"var(--text3)",borderLeft:"0.5px solid var(--border-c)",paddingLeft:3}}>{d}</div>)}</div>
            {tmItems.length===0
              ?<div style={{textAlign:"center",padding:32,color:"var(--text3)"}}>{sortedSel.length>1?"No campaigns or ROs in selected months":"No campaigns or ROs this month"}</div>
              :tmItems.map(m=>{
                const bg=m._type==="ro"?(RO_STATUS_COLOR[m.status]||"#3B6D11"):(CH_COLORS[m.channel]||"#534AB7");
                const label=m._type==="ro"?`[RO] ${m.campaign.substring(0,16)}`:m.campaign.substring(0,18);
                return(
                  <div key={m.id} style={{display:"flex",alignItems:"center",marginBottom:6}}>
                    <div className="timeline-label" title={m.client}>{m.client}</div>
                    <div className="timeline-track">
                      <div className="timeline-bar" style={{left:bLeft(m),width:bWidth(m),background:bg}}
                        onClick={()=>setSel(m)}>{label}</div>
                    </div>
                  </div>
                );
              })
            }
            <div style={{display:"flex",gap:12,marginTop:12,flexWrap:"wrap"}}>
              {Object.entries(CH_COLORS).map(([ch,c])=><div key={ch} style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:"var(--text2)"}}><div style={{width:10,height:10,borderRadius:2,background:c}}/>{ch}</div>)}
              <div style={{display:"flex",alignItems:"center",gap:4,fontSize:11,color:"var(--text2)"}}><div style={{width:10,height:10,borderRadius:2,background:"#3B6D11"}}/>[RO]</div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
});

/* ═══ FINANCE ═══ */
function printInvoice(inv,settings={}){
  const bal=inv.amount-inv.paid;const sl=bal<=0?"PAID":bal<inv.amount?"PARTIAL":"UNPAID";
  const sc=bal<=0?"#3B6D11":bal<inv.amount?"#854F0B":"#A32D2D";const sb=bal<=0?"#EAF3DE":bal<inv.amount?"#FAEEDA":"#FCEBEB";
  const sym=CURRENCIES[inv.currency||"NGN"]?.symbol||"₦";
  const fmtAmt=n=>sym+Number(n).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS});
  const taxAmt=bal*(settings.taxRate||7.5)/100;
  const html=`<!DOCTYPE html><html><head><title>Invoice ${inv.id}</title><style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:system-ui;color:#1a1a1a;padding:48px;max-width:700px;margin:auto;font-size:13px}.hdr{display:flex;justify-content:space-between;margin-bottom:40px}.brand{font-size:22px;font-weight:800;color:#534AB7}.badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:700;background:${sb};color:${sc};margin-top:6px}hr{border:none;border-top:1px solid #eee;margin:24px 0}.parties{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-bottom:32px}table{width:100%;border-collapse:collapse;margin-bottom:28px}th{text-align:left;font-size:11px;color:#999;padding:8px 12px;background:#f8f8f6;border-bottom:1px solid #eee}td{padding:11px 12px;border-bottom:1px solid #f4f4f4}.totals{margin-left:auto;width:280px;border:1px solid #eee;border-radius:8px;overflow:hidden}.trow{display:flex;justify-content:space-between;padding:9px 16px;border-bottom:1px solid #f4f4f4}.trow:last-child{background:#f8f8f6;font-weight:700;font-size:14px;color:${sc}}.footer{margin-top:48px;font-size:11px;color:#bbb;text-align:center;border-top:1px solid #f0f0f0;padding-top:16px}</style></head><body><div class="hdr"><div><div class="brand">${settings.companyName||"MediaHub"}</div><div style="font-size:11px;color:#aaa;margin-top:3px">${settings.tagline||"Media Agency Platform · Lagos, Nigeria"}</div></div><div style="text-align:right"><h1 style="font-size:26px;color:#534AB7;font-weight:800">INVOICE</h1><p style="font-size:12px;color:#666;margin-top:3px"><b>${inv.id}</b></p><p style="font-size:12px;color:#666;margin-top:3px">Due: ${inv.due}</p><div class="badge">${sl}</div></div></div><hr/><div class="parties"><div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px">Bill To</div><div style="font-size:15px;font-weight:700">${inv.client}</div></div><div><div style="font-size:10px;color:#aaa;text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px">Issued By</div><div style="font-size:15px;font-weight:700">${settings.companyName||"MediaHub"}</div><div style="font-size:12px;color:#777">${settings.address||"Lagos, Nigeria"}</div></div></div><table><thead><tr><th>Description</th><th>MPO Ref</th><th style="text-align:right">Amount</th></tr></thead><tbody><tr><td>Media placement services</td><td style="font-family:monospace">${inv.mpo}</td><td style="text-align:right;font-weight:600">${fmtAmt(inv.amount)}</td></tr></tbody></table><div class="totals"><div class="trow"><span>Subtotal</span><span>${fmtAmt(inv.amount)}</span></div><div class="trow"><span>VAT (${settings.taxRate||7.5}%)</span><span>${fmtAmt(taxAmt)}</span></div><div class="trow"><span>Received</span><span style="color:#3B6D11">${fmtAmt(inv.paid)}</span></div><div class="trow"><span>${bal>0?"Balance Due":"Fully Paid"}</span><span>${fmtAmt(Math.abs(bal)+taxAmt)}</span></div></div><div class="footer">Payment Terms: Net ${settings.paymentTerms||30} · ${settings.companyEmail||""} · Generated by ${settings.companyName||"MediaHub"}</div></body></html>`;
  const w=window.open("","_blank","width=780,height=920");w.document.write(html);w.document.close();w.onload=()=>w.print();
}

const EINV={client:"",mpo:"",amount:"",due:"",currency:"NGN",docs:[]};
const EPAY={vendor:"",mpo:"",amount:"",due:"",description:"",currency:"NGN"};
const FinancePage = React.memo(function FinancePage({receivables,setReceivables,payables,setPayables,mpos,clients,toast,user,addAudit,settings,comments,onAddComment}){
  const [mainTab,setMainTab]=useState("receivables");
  const [recTab,setRecTab]=useState("all");const [payTab,setPayTab]=useState("all");
  const [logId,setLogId]=useState(null);const [logMode,setLogMode]=useState("rec");const [logAmt,setLogAmt]=useState("");
  const [showInv,setShowInv]=useState(false);const [invF,setInvF]=useState({...EINV,currency:settings.defaultCurrency||"NGN"});const [invE,setInvE]=useState({});
  const [showPay,setShowPay]=useState(false);const [payF,setPayF]=useState({...EPAY,currency:settings.defaultCurrency||"NGN"});const [payE,setPayE]=useState({});
  const [selected,setSelected]=useState(new Set());
  const [docsFor,setDocsFor]=useState(null);
  const [commentsFor,setCommentsFor]=useState(null);
  const canEdit=user.permissions.includes("finance");
  const dCcy=settings.defaultCurrency||"NGN";
  const lR=receivables.map(r=>({...r,status:computeStatus(r)}));
  const lP=payables.map(p=>({...p,status:computeStatus(p)}));
  const fR=recTab==="all"?lR:lR.filter(r=>r.status===recTab);
  const fP=payTab==="all"?lP:lP.filter(p=>p.status===payTab);
  const rOut=lR.reduce((a,r)=>a+convertAmt(r.amount-r.paid,r.currency||"NGN",dCcy),0);
  const rCol=lR.reduce((a,r)=>a+convertAmt(r.paid,r.currency||"NGN",dCcy),0);
  const rRate=rCol+rOut>0?Math.round(rCol/(rCol+rOut)*100):0;
  const pOwed=lP.reduce((a,p)=>a+convertAmt(p.amount-p.paid,p.currency||"NGN",dCcy),0);
  const pSet=lP.reduce((a,p)=>a+convertAmt(p.paid,p.currency||"NGN",dCcy),0);
  const sym=CURRENCIES[dCcy]?.symbol||"₦";
  const openLog=(id,mode)=>{setLogId(id);setLogMode(mode);setLogAmt("");};
  const doLog=()=>{const amt=Number(logAmt);if(!amt||amt<=0)return;if(logMode==="rec"){setReceivables(p=>p.map(r=>r.id===logId?{...r,paid:Math.min(r.paid+amt,r.amount)}:r));addAudit("logged payment","Invoice",logId,`Logged ${fmt(amt)} on ${logId}`,"payment");toast("Payment logged");}else{setPayables(p=>p.map(r=>r.id===logId?{...r,paid:Math.min(r.paid+amt,r.amount)}:r));toast("Vendor payment logged");}setLogId(null);};
  const advanceWf=inv=>{const next=WF_NEXT[inv.wfStatus];if(!next)return;setReceivables(p=>p.map(r=>r.id===inv.id?{...r,wfStatus:next}:r));addAudit("advanced workflow","Invoice",inv.id,`${inv.id}: ${WF_LABELS[inv.wfStatus]} → ${WF_LABELS[next]}`,"workflow");toast(`${inv.id} → ${WF_LABELS[next]}`);};
  const valInv=()=>{const e={};if(!invF.client.trim())e.client="Required";if(!invF.mpo.trim())e.mpo="Required";if(!invF.amount||isNaN(invF.amount)||Number(invF.amount)<=0)e.amount="Required";if(!invF.due)e.due="Required";setInvE(e);return!Object.keys(e).length;};
  const createInv=()=>{if(!valInv())return;const newId=nextId(receivables,"INV");setReceivables(p=>[...p,{id:newId,...invF,amount:Number(invF.amount),paid:0,wfStatus:"draft",docs:[]}]);addAudit("created","Invoice",newId,`Created ${newId} for ${invF.client}`,"create");toast("Invoice created");setInvF({...EINV,currency:dCcy});setShowInv(false);};
  const valPay=()=>{const e={};if(!payF.vendor.trim())e.vendor="Required";if(!payF.mpo.trim())e.mpo="Required";if(!payF.amount||isNaN(payF.amount)||Number(payF.amount)<=0)e.amount="Required";if(!payF.due)e.due="Required";setPayE(e);return!Object.keys(e).length;};
  const createPay=()=>{if(!valPay())return;setPayables(p=>[...p,{id:nextId(payables,"PAY"),...payF,amount:Number(payF.amount),paid:0,docs:[]}]);toast("Payable recorded");setPayF({...EPAY,currency:dCcy});setShowPay(false);};
  const updateRecDocs=(id,docs)=>setReceivables(p=>p.map(r=>r.id===id?{...r,docs}:r));
  const logItem=logId?(logMode==="rec"?lR.find(r=>r.id===logId):lP.find(r=>r.id===logId)):null;
  const cur=mainTab==="receivables"?fR:fP;
  const toggleSel=id=>setSelected(s=>{const n=new Set(s);n.has(id)?n.delete(id):n.add(id);return n;});
  const toggleAll=()=>setSelected(s=>s.size===cur.length?new Set():new Set(cur.map(r=>r.id)));
  const docInv=docsFor?lR.find(r=>r.id===docsFor):null;
  return(
    <div>
      {logId&&(<Modal title="Log Payment" onClose={()=>setLogId(null)}>
        {logItem&&<div style={{marginBottom:14,padding:"10px 12px",background:"var(--bg3)",borderRadius:8,fontSize:12}}><strong>{logItem.client||logItem.vendor}</strong> · {logItem.id} · Balance: <strong style={{color:"#A32D2D"}}>{fmtCcy(logItem.amount-logItem.paid,logItem.currency||"NGN",dCcy)}</strong></div>}
        <FF id="la" label="Amount"><input id="la" className="form-input" type="number" min="0" value={logAmt} onChange={e=>setLogAmt(e.target.value)}/></FF>
        <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:12}}><button className="btn" onClick={()=>setLogId(null)}>Cancel</button><button className="btn btn-primary" onClick={doLog}>Confirm</button></div>
      </Modal>)}
      {showInv&&(<Modal title="Create Invoice" onClose={()=>setShowInv(false)}>
        <FF id="ic" label="Client" error={invE.client}><select id="ic" className={`form-input ${invE.client?"error":""}`} value={invF.client} onChange={e=>setInvF(f=>({...f,client:e.target.value}))}><option value="">— Select —</option>{clients.filter(c=>c.type==="Client").map(c=><option key={c.id} value={c.name}>{c.name}</option>)}</select></FF>
        <FF id="im" label="MPO" error={invE.mpo}><select id="im" className={`form-input ${invE.mpo?"error":""}`} value={invF.mpo} onChange={e=>setInvF(f=>({...f,mpo:e.target.value}))}><option value="">— Select —</option>{mpos.map(m=><option key={m.id} value={m.id}>{m.id} · {m.client}</option>)}</select></FF>
        <div className="form-grid">
          <FF id="ia" label="Amount" error={invE.amount}><input id="ia" className={`form-input ${invE.amount?"error":""}`} type="number" min="0" value={invF.amount} onChange={e=>setInvF(f=>({...f,amount:e.target.value}))}/></FF>
          <FF id="iccy" label="Currency"><select id="iccy" className="form-input" value={invF.currency} onChange={e=>setInvF(f=>({...f,currency:e.target.value}))}>{Object.entries(CURRENCIES).map(([k,v])=><option key={k} value={k}>{v.flag} {k}</option>)}</select></FF>
        </div>
        <FF id="id2" label="Due Date" error={invE.due}><input id="id2" className={`form-input ${invE.due?"error":""}`} type="date" value={invF.due} onChange={e=>setInvF(f=>({...f,due:e.target.value}))}/></FF>
        {invF.amount&&!isNaN(invF.amount)&&<p style={{fontSize:12,color:"var(--text3)",marginBottom:12}}>Preview: {fmtCcy(Number(invF.amount),invF.currency,dCcy)}</p>}
        <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:8}}><button className="btn" onClick={()=>setShowInv(false)}>Cancel</button><button className="btn btn-primary" onClick={createInv}>Create</button></div>
      </Modal>)}
      {showPay&&(<Modal title="Record Payable" onClose={()=>setShowPay(false)}>
        <FF id="pv" label="Vendor" error={payE.vendor}><select id="pv" className={`form-input ${payE.vendor?"error":""}`} value={payF.vendor} onChange={e=>setPayF(f=>({...f,vendor:e.target.value}))}><option value="">— Select —</option>{clients.filter(c=>c.type==="Vendor").map(c=><option key={c.id} value={c.name}>{c.name}</option>)}</select></FF>
        <FF id="pm" label="MPO" error={payE.mpo}><select id="pm" className={`form-input ${payE.mpo?"error":""}`} value={payF.mpo} onChange={e=>setPayF(f=>({...f,mpo:e.target.value}))}><option value="">— Select —</option>{mpos.map(m=><option key={m.id} value={m.id}>{m.id} · {m.vendor}</option>)}</select></FF>
        <FF id="pd" label="Description"><input id="pd" className="form-input" value={payF.description} onChange={e=>setPayF(f=>({...f,description:e.target.value}))}/></FF>
        <div className="form-grid">
          <FF id="pa" label="Amount" error={payE.amount}><input id="pa" className={`form-input ${payE.amount?"error":""}`} type="number" min="0" value={payF.amount} onChange={e=>setPayF(f=>({...f,amount:e.target.value}))}/></FF>
          <FF id="pccy" label="Currency"><select id="pccy" className="form-input" value={payF.currency} onChange={e=>setPayF(f=>({...f,currency:e.target.value}))}>{Object.entries(CURRENCIES).map(([k,v])=><option key={k} value={k}>{v.flag} {k}</option>)}</select></FF>
        </div>
        <FF id="pdd" label="Due Date" error={payE.due}><input id="pdd" className={`form-input ${payE.due?"error":""}`} type="date" value={payF.due} onChange={e=>setPayF(f=>({...f,due:e.target.value}))}/></FF>
        <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:8}}><button className="btn" onClick={()=>setShowPay(false)}>Cancel</button><button className="btn btn-primary" onClick={createPay}>Record</button></div>
      </Modal>)}
      {commentsFor&&(<Modal title="Discussion" onClose={()=>setCommentsFor(null)} wide>
        <CommentsPanel entityId={commentsFor} entityLabel={`Invoice ${commentsFor} — ${lR.find(r=>r.id===commentsFor)?.client||""}`} comments={comments} currentUser={user} onAddComment={onAddComment}/>
      </Modal>)}
      {docsFor&&docInv&&(<Modal title={`Documents — ${docInv.id}`} onClose={()=>setDocsFor(null)}>
        <DocPanel entityId={docsFor} entityDocs={docInv.docs||[]} onSave={docs=>updateRecDocs(docsFor,docs)} canEdit={canEdit} workspaceId={user?.workspace_id} currentUser={user}/>
      </Modal>)}

      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20,flexWrap:"wrap",gap:8}}>
        <div className="tabs" style={{marginBottom:0}}>
          <button className={`tab ${mainTab==="receivables"?"active":""}`} onClick={()=>{setMainTab("receivables");setSelected(new Set());}}>💰 Receivables</button>
          <button className={`tab ${mainTab==="payables"?"active":""}`} onClick={()=>{setMainTab("payables");setSelected(new Set());}}>🧾 Payables</button>
        </div>
        {canEdit&&(mainTab==="receivables"?<button className="btn btn-primary btn-sm" onClick={()=>setShowInv(true)}>+ New Invoice</button>:<button className="btn btn-sm" style={{background:"#FFF4E5",color:"#8B4500",borderColor:"#F5C97A"}} onClick={()=>setShowPay(true)}>+ Record Payable</button>)}
      </div>
      {dCcy!=="NGN"&&<div style={{fontSize:11,color:"var(--text3)",marginBottom:12}}>Values shown in {CURRENCIES[dCcy]?.flag} {dCcy} · Converted at indicative rates</div>}

      {mainTab==="receivables"&&(<div>
        {/* WF pipeline */}
        {user.permissions.includes("invoice-wf")&&(
          <div className="card" style={{marginBottom:16}}>
            <div className="card-header"><span className="card-title">Invoice Pipeline</span></div>
            <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
              {WF_STEPS.map(s=>{const count=lR.filter(r=>r.wfStatus===s).length;return(
                <div key={s} style={{flex:1,minWidth:80,background:"var(--bg3)",borderRadius:8,padding:"10px 14px",textAlign:"center"}}>
                  <div style={{fontSize:20,fontWeight:700}}>{count}</div><WFBadge s={s}/>
                </div>
              );})}
            </div>
          </div>
        )}
        <div className="stat-grid" style={{gridTemplateColumns:"repeat(4,1fr)"}}>
          {[{l:"Outstanding",v:fmtK(rOut,sym)},{l:"Collected",v:fmtK(rCol,sym)},{l:"Overdue",v:lR.filter(r=>r.status==="overdue").length},{l:"Rate",v:`${rRate}%`}].map(s=><div key={s.l} className="stat-card"><div className="stat-label">{s.l}</div><div className="stat-value">{s.v}</div></div>)}
        </div>
        <div className="card">
          <div className="card-header"><div className="tabs" style={{marginBottom:0}}>{["all","paid","partial","overdue","pending"].map(t=><button key={t} className={`tab ${recTab===t?"active":""}`} onClick={()=>setRecTab(t)}>{t}</button>)}</div></div>
          <div className="table-wrap"><table>
            <thead><tr><th><input type="checkbox" checked={selected.size===fR.length&&fR.length>0} onChange={toggleAll}/></th><th>Invoice</th><th>Client</th><th>Amount</th><th>CCY</th><th>Paid</th><th>Balance</th><th>Due</th><th>Status</th><th>Workflow</th><th></th></tr></thead>
            <tbody>{fR.length===0?<tr className="empty-row"><td colSpan={11}>No invoices</td></tr>
            :fR.map(r=>(
              <tr key={r.id} style={{background:selected.has(r.id)?"var(--brand-light)":""}}>
                <td><input type="checkbox" checked={selected.has(r.id)} onChange={()=>toggleSel(r.id)}/></td>
                <td style={{fontFamily:"monospace",fontSize:12,fontWeight:500}}>{r.id}</td>
                <td>{r.client}</td>
                <td style={{fontWeight:500}}>{fmtCcy(r.amount,r.currency||"NGN",dCcy)}</td>
                <td><span className="rate-tag">{r.currency||"NGN"}</span></td>
                <td style={{color:"var(--text2)"}}>{fmtCcy(r.paid,r.currency||"NGN",dCcy)}</td>
                <td style={{fontWeight:500,color:r.amount-r.paid>0?"#A32D2D":"#3B6D11"}}>{fmtCcy(r.amount-r.paid,r.currency||"NGN",dCcy)}</td>
                <td style={{fontSize:12,color:r.status==="overdue"?"#A32D2D":"var(--text2)"}}>{r.due}</td>
                <td><SBadge s={r.status}/></td>
                <td><WFBadge s={r.wfStatus||"draft"}/></td>
                <td><div className="action-row">
                  {r.status!=="paid"&&canEdit&&<button className="btn btn-sm" onClick={()=>openLog(r.id,"rec")}>Pay</button>}
                  {canEdit&&WF_NEXT[r.wfStatus]&&<button className="btn btn-sm btn-ghost" onClick={()=>advanceWf(r)}>→{WF_LABELS[WF_NEXT[r.wfStatus]]}</button>}
                  <button className="btn btn-sm btn-ghost" title={`Comments (${(comments[r.id]||[]).length})`} onClick={()=>setCommentsFor(r.id)}>💬{(comments[r.id]||[]).length>0&&<span className="collab-badge">{(comments[r.id]||[]).length}</span>}</button>
                  <button className="btn btn-sm btn-ghost" title={`Docs (${(r.docs||[]).length})`} onClick={()=>setDocsFor(r.id)}>📎{(r.docs||[]).length>0&&<span style={{fontSize:9}}>{(r.docs||[]).length}</span>}</button>
                  <button className="btn btn-sm btn-ghost" onClick={()=>printInvoice(r,settings)}>🖨</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      </div>)}
      {mainTab==="payables"&&(<div>
        <div className="stat-grid" style={{gridTemplateColumns:"repeat(4,1fr)"}}>
          {[{l:"Owed",v:fmtK(pOwed,sym)},{l:"Settled",v:fmtK(pSet,sym)},{l:"Overdue",v:lP.filter(p=>p.status==="overdue").length},{l:"Rate",v:`${pOwed+pSet>0?Math.round(pSet/(pOwed+pSet)*100):0}%`}].map(s=><div key={s.l} className="stat-card" style={{borderLeft:"3px solid #F5C97A"}}><div className="stat-label">{s.l}</div><div className="stat-value" style={{color:"#8B4500"}}>{s.v}</div></div>)}
        </div>
        <div className="card">
          <div className="card-header"><div className="tabs" style={{marginBottom:0}}>{["all","paid","partial","overdue","pending"].map(t=><button key={t} className={`tab ${payTab===t?"active":""}`} onClick={()=>setPayTab(t)}>{t}</button>)}</div></div>
          <div className="table-wrap"><table>
            <thead><tr><th><input type="checkbox" checked={selected.size===fP.length&&fP.length>0} onChange={toggleAll}/></th><th>ID</th><th>Vendor</th><th>Desc</th><th>Amount</th><th>CCY</th><th>Paid</th><th>Balance</th><th>Due</th><th>Status</th><th></th></tr></thead>
            <tbody>{fP.length===0?<tr className="empty-row"><td colSpan={11}>No payables</td></tr>
            :fP.map(p=>(
              <tr key={p.id} style={{background:selected.has(p.id)?"#fff8ec":""}}>
                <td><input type="checkbox" checked={selected.has(p.id)} onChange={()=>toggleSel(p.id)}/></td>
                <td style={{fontFamily:"monospace",fontSize:12,fontWeight:500}}>{p.id}</td>
                <td>{p.vendor}</td><td style={{fontSize:12,color:"var(--text2)"}}>{p.description}</td>
                <td style={{fontWeight:500}}>{fmtCcy(p.amount,p.currency||"NGN",dCcy)}</td>
                <td><span className="rate-tag">{p.currency||"NGN"}</span></td>
                <td style={{color:"var(--text2)"}}>{fmtCcy(p.paid,p.currency||"NGN",dCcy)}</td>
                <td style={{fontWeight:500,color:p.amount-p.paid>0?"#8B4500":"#3B6D11"}}>{fmtCcy(p.amount-p.paid,p.currency||"NGN",dCcy)}</td>
                <td style={{fontSize:12,color:p.status==="overdue"?"#A32D2D":"var(--text2)"}}>{p.due}</td>
                <td><SBadge s={p.status}/></td>
                <td>{p.status!=="paid"&&canEdit&&<button className="btn btn-sm" style={{background:"#FFF4E5",color:"#8B4500",borderColor:"#F5C97A"}} onClick={()=>openLog(p.id,"pay")}>Mark paid</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      </div>)}
      {selected.size>0&&(<div className="bulk-bar"><span className="bulk-count">{selected.size}</span><span>selected</span><button className="btn btn-sm" style={{background:"#333",color:"#aaa",border:"0.5px solid #555"}} onClick={()=>{const src=mainTab==="receivables"?lR:lP;const rows=[["ID","Party","Amount","Currency","Due","Status"],...src.filter(r=>selected.has(r.id)).map(r=>[r.id,r.client||r.vendor,r.amount,r.currency||"NGN",r.due,r.status])];const csv=rows.map(r=>r.map(c=>`"${c}"`).join(",")).join("\n");const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);a.download="finance.csv";a.click();toast("Exported","info");setSelected(new Set());}}>Export CSV</button><button className="btn btn-sm" style={{background:"#5a1a1a",color:"#f88",border:"0.5px solid #7a2a2a"}} onClick={()=>{if(!confirm(`Delete ${selected.size} item${selected.size!==1?"s":""}? This cannot be undone.`))return;if(mainTab==="receivables"){selected.forEach((id:any)=>setReceivables(p=>p.filter(r=>r.id!==id)));addAudit("deleted","Invoice","bulk",`Bulk deleted ${selected.size} invoices`,"delete");}else{selected.forEach((id:any)=>setPayables(p=>p.filter(r=>r.id!==id)));addAudit("deleted","Payable","bulk",`Bulk deleted ${selected.size} payables`,"delete");}toast(`Deleted ${selected.size} item${selected.size!==1?"s":""}`, "error");setSelected(new Set());}}>Delete</button><button className="btn btn-sm btn-ghost" style={{color:"#aaa",marginLeft:"auto"}} onClick={()=>setSelected(new Set())}>✕</button></div>)}
    </div>
  );
});

/* ═══ REVENUE TARGET PAGE ═══ */
const RevenueTargetPage = React.memo(function RevenueTargetPage({mpos,ros=[],settings,setSettings,user,revTargetsData=[],onSaveTarget,onDeleteTarget,renderPipeline}:{renderPipeline?:(a:{year:number,target:number,booked:number,fm:(v:number)=>string})=>any,mpos:any[],ros?:any[],settings:any,setSettings:any,user:any,revTargetsData:any[],onSaveTarget:(adv:string,amt:number,yr:number)=>Promise<void>,onDeleteTarget:(adv:string,yr:number)=>Promise<void>}){
  const canEdit=user?.role==="admin"||user?.role==="manager";
  const now=new Date();
  const todayLocal=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
  const initialRevYear:number=settings.revYear||now.getFullYear();
  const [rtNewAdv,setRtNewAdv]=useState("");
  const [rtNewTarget,setRtNewTarget]=useState("");
  const [rtEditing,setRtEditing]=useState<string|null>(null);
  const [rtEditAmt,setRtEditAmt]=useState("");
  const [rtEditName,setRtEditName]=useState("");
  const [rtPeriod,setRtPeriod]=useState("year");
  const [rtPeriodMonth,setRtPeriodMonth]=useState(`${initialRevYear}-${String(now.getMonth()+1).padStart(2,"0")}`);
  const [rtPeriodQuarter,setRtPeriodQuarter]=useState(`Q${Math.floor(now.getMonth()/3)+1}`);
  const [rtPeriodWeekDate,setRtPeriodWeekDate]=useState(todayLocal);
  const [rtPeriodFrom,setRtPeriodFrom]=useState(`${initialRevYear}-01-01`);
  const [rtPeriodTo,setRtPeriodTo]=useState(`${initialRevYear}-12-31`);
  const [rtExportWeeklySheets,setRtExportWeeklySheets]=useState(false);

  const dCcy=settings.defaultCurrency||"NGN";
  const sym=CURRENCIES[dCcy]?.symbol||"₦";
  const whtSetting=Number(settings?.whtRate??5);
  const whtRate=Number.isFinite(whtSetting)?whtSetting:5;
  const mpoById=useMemo(()=>new Map((mpos||[]).map((m:any)=>[m.id,m])),[mpos]);
  const revYear:number=settings.revYear||now.getFullYear();
  const yearStart=`${revYear}-01-01`;
  const yearEnd=`${revYear}-12-31`;
  const sameYear=(date:string)=>String(date||"").startsWith(`${revYear}-`);
  const activeMonthKey=sameYear(rtPeriodMonth+"-01")?rtPeriodMonth:`${revYear}-${String(now.getFullYear()===revYear?now.getMonth()+1:1).padStart(2,"0")}`;
  const activeWeekDate=rtPeriodWeekDate>=yearStart&&rtPeriodWeekDate<=yearEnd?rtPeriodWeekDate:(now.getFullYear()===revYear?todayLocal:yearStart);
  const activeCustomFrom=rtPeriodFrom>=yearStart&&rtPeriodFrom<=yearEnd?rtPeriodFrom:yearStart;
  const activeCustomTo=rtPeriodTo>=yearStart&&rtPeriodTo<=yearEnd?rtPeriodTo:yearEnd;
  // Build revTargets from the Supabase table rows for the selected year
  const revTargets:Record<string,number>=Object.fromEntries(
    revTargetsData.filter((r:any)=>r.rev_year===revYear).map((r:any)=>[r.advertiser,Number(r.target)])
  );
  const currentMonthKey=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  const monthsElapsed=now.getFullYear()===revYear?now.getMonth()+1:12;

  const wkStart=new Date(now);wkStart.setDate(now.getDate()-now.getDay());wkStart.setHours(0,0,0,0);
  const wkEnd=new Date(wkStart);wkEnd.setDate(wkStart.getDate()+6);wkEnd.setHours(23,59,59,999);

  const localDate=(date:string)=>new Date(`${date}T12:00:00`);
  const toDateStr=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  const periodDays=(start:string,end:string)=>start&&end&&start<=end?Math.round((localDate(end).getTime()-localDate(start).getTime())/864e5)+1:0;
  const yearDays=periodDays(yearStart,yearEnd);
  const periodTarget=(annualTarget:number,period:any)=>yearDays>0?annualTarget*(period.days/yearDays):0;
  const formatPeriodDate=(date:string)=>localDate(date).toLocaleDateString("en-NG",{month:"short",day:"numeric",year:"numeric"});
  const formatShortPeriodDate=(date:string)=>localDate(date).toLocaleDateString("en-NG",{month:"short",day:"numeric"});
  const formatRangeLabel=(start:string,end:string)=>start===end?formatPeriodDate(start):`${formatPeriodDate(start)} to ${formatPeriodDate(end)}`;
  const getWeekBoundsForDate=(date:string)=>{
    const base=localDate(date);
    const start=new Date(base);start.setDate(base.getDate()-base.getDay());
    const end=new Date(start);end.setDate(start.getDate()+6);
    const rawStart=toDateStr(start),rawEnd=toDateStr(end);
    return {start:rawStart<yearStart?yearStart:rawStart,end:rawEnd>yearEnd?yearEnd:rawEnd};
  };
  const buildPeriod=()=>{
    if(rtPeriod==="ytd"){
      const ytdEnd=revYear<now.getFullYear()?yearEnd:revYear>now.getFullYear()?yearStart:todayLocal;
      return {key:"ytd",start:yearStart,end:ytdEnd,label:`YTD ${revYear}`};
    }
    if(rtPeriod==="quarter"){
      const qNum=Math.max(1,Math.min(4,Number(String(rtPeriodQuarter).replace("Q",""))||1));
      const startMonth=(qNum-1)*3+1;
      const endMonth=startMonth+2;
      const lastDay=new Date(revYear,endMonth,0).getDate();
      return {key:"quarter",start:`${revYear}-${String(startMonth).padStart(2,"0")}-01`,end:`${revYear}-${String(endMonth).padStart(2,"0")}-${String(lastDay).padStart(2,"0")}`,label:`Q${qNum} ${revYear}`};
    }
    if(rtPeriod==="month"){
      const bounds=getMonthBounds(activeMonthKey);
      return {key:"month",start:bounds.start,end:bounds.end,label:localDate(`${activeMonthKey}-01`).toLocaleDateString("en-NG",{month:"long",year:"numeric"})};
    }
    if(rtPeriod==="week"){
      const bounds=getWeekBoundsForDate(activeWeekDate);
      return {key:"week",start:bounds.start,end:bounds.end,label:`Week of ${formatPeriodDate(activeWeekDate)}`};
    }
    if(rtPeriod==="custom"){
      const start=activeCustomFrom<=activeCustomTo?activeCustomFrom:activeCustomTo;
      const end=activeCustomFrom<=activeCustomTo?activeCustomTo:activeCustomFrom;
      return {key:"custom",start,end,label:formatRangeLabel(start,end)};
    }
    return {key:"year",start:yearStart,end:yearEnd,label:`Jan-Dec ${revYear}`};
  };
  const selectedPeriodBase=buildPeriod();
  const selectedPeriod={...selectedPeriodBase,days:periodDays(selectedPeriodBase.start,selectedPeriodBase.end)};
  const dateInSelectedPeriod=(date:string)=>date>=selectedPeriod.start&&date<=selectedPeriod.end;
  const clampPeriod=(start:string,end:string,period:any)=>({
    start:start<period.start?period.start:start,
    end:end>period.end?period.end:end,
  });
  const reportPeriodLabel=(period:any)=>period.start===period.end?formatShortPeriodDate(period.start):`${formatShortPeriodDate(period.start)}-${formatShortPeriodDate(period.end)}`;
  const getReportMonthPeriod=(period:any)=>{
    const anchor=(todayLocal>=period.start&&todayLocal<=period.end)?todayLocal:period.end;
    const bounds=getMonthBounds(anchor.slice(0,7));
    const clipped=clampPeriod(bounds.start,bounds.end,period);
    return {...clipped,label:localDate(`${anchor.slice(0,7)}-01`).toLocaleDateString("en-NG",{month:"short",year:"numeric"})};
  };
  const getReportWeekPeriod=(period:any)=>{
    const anchor=(todayLocal>=period.start&&todayLocal<=period.end)?todayLocal:period.end;
    const bounds=getWeekBoundsForDate(anchor);
    const clipped=clampPeriod(bounds.start,bounds.end,period);
    return {...clipped,label:reportPeriodLabel(clipped)};
  };
  const reportMonthPeriod=getReportMonthPeriod(selectedPeriod);
  const reportWeekPeriod=getReportWeekPeriod(selectedPeriod);
  const dateInReportMonth=(date:string)=>date>=reportMonthPeriod.start&&date<=reportMonthPeriod.end;
  const dateInReportWeek=(date:string)=>date>=reportWeekPeriod.start&&date<=reportWeekPeriod.end;
  const bookedMonthHeader=`BOOKED THIS MONTH (${reportMonthPeriod.label.toUpperCase()})`;
  const bookedWeekHeader=`BOOKED THIS WEEK (${reportWeekPeriod.label.toUpperCase()})`;
  const buildWeeklyPeriods=(start:string,end:string)=>{
    const periods:any[]=[];
    if(!start||!end||start>end) return periods;
    let cur=localDate(start);
    const last=localDate(end);
    while(cur<=last){
      const periodStart=toDateStr(cur);
      const weekEnd=new Date(cur);weekEnd.setDate(cur.getDate()+(6-cur.getDay()));
      if(weekEnd>last) weekEnd.setTime(last.getTime());
      const periodEnd=toDateStr(weekEnd);
      periods.push({key:`week-${periods.length+1}`,start:periodStart,end:periodEnd,label:`Week ${periods.length+1} (${formatShortPeriodDate(periodStart)} - ${formatShortPeriodDate(periodEnd)})`,days:periodDays(periodStart,periodEnd)});
      cur=new Date(weekEnd);cur.setDate(cur.getDate()+1);
    }
    return periods;
  };
  const selectedWeeklyPeriods=buildWeeklyPeriods(selectedPeriod.start,selectedPeriod.end);

  const normName=(v:any)=>String(v||"").trim().toUpperCase();
  const roAdvertiserNames=(ro:any)=>{
    const linkedMpo=mpoById.get(ro.mpoId);
    return [ro.client,ro.agency,linkedMpo?.client,linkedMpo?.agency].map(normName).filter(Boolean);
  };
  const dateInSelectedYear=(date:string)=>date.startsWith(`${revYear}-`);
  const dateToCurrentMonth=(date:string)=>dateInSelectedYear(date)&&date.slice(0,7)<=currentMonthKey;
  const dateInCurrentMonth=(date:string)=>date.slice(0,7)===currentMonthKey;
  const dateInCurrentWeek=(date:string)=>{
    const d=new Date(`${date}T12:00:00`);
    return d>=wkStart&&d<=wkEnd;
  };
  const dateInQ1=(date:string)=>dateInSelectedYear(date)&&date.slice(5,7)<="03";
  const sumRoValue=(sourceRos:any[],dateFilter:any)=>(sourceRos||[]).reduce((a:number,ro:any)=>
    a+convertAmt(getRoScheduleValue(ro,whtRate,dateFilter),ro.currency||"NGN",dCcy),0);

  const totalTarget=Object.values(revTargets).reduce((a,v)=>a+Number(v||0),0);
  const totalBooked=sumRoValue(ros,dateInSelectedYear);
  const annualGap=totalBooked-totalTarget;
  const annualPct=totalTarget>0?((totalBooked/totalTarget)*100).toFixed(2):0;
  const totalPeriodTarget=periodTarget(totalTarget,selectedPeriod);
  const bookedInPeriod=sumRoValue(ros,dateInSelectedPeriod);
  const periodGap=bookedInPeriod-totalPeriodTarget;
  const periodPct=totalPeriodTarget>0?((bookedInPeriod/totalPeriodTarget)*100).toFixed(2):0;
  const monthProj=totalTarget>0?Math.round(totalTarget/12*monthsElapsed):0;
  const bookedToMonth=sumRoValue(ros,dateToCurrentMonth);
  const monthlyGap=bookedToMonth-monthProj;
  const monthlyPct=monthProj>0?((bookedToMonth/monthProj)*100).toFixed(2):0;
  const bookedWeek=sumRoValue(ros,dateInReportWeek);
  const bookedMonth=sumRoValue(ros,dateInReportMonth);
  const q1Booked=sumRoValue(ros,dateInQ1);
  const q1Target=totalTarget>0?Math.round(totalTarget/4):0;
  const q1Gap=q1Booked-q1Target;
  const q1Pct=q1Target>0?((q1Booked/q1Target)*100).toFixed(2):0;

  const buildRevenueRowsForPeriod=(period:any,monthPeriod:any=reportMonthPeriod,weekPeriod:any=reportWeekPeriod)=>Object.keys(revTargets).map(adv=>{
    const advUp=normName(adv);
    const advRos=(ros||[]).filter((ro:any)=>roAdvertiserNames(ro).includes(advUp));
    const dateInPeriod=(date:string)=>date>=period.start&&date<=period.end;
    const dateInMonthPeriod=(date:string)=>date>=monthPeriod.start&&date<=monthPeriod.end;
    const dateInWeekPeriod=(date:string)=>date>=weekPeriod.start&&date<=weekPeriod.end;
    const booked=sumRoValue(advRos,dateInSelectedYear);
    const inMonth=sumRoValue(advRos,dateInMonthPeriod);
    const inWeek=sumRoValue(advRos,dateInWeekPeriod);
    const periodBooked=sumRoValue(advRos,dateInPeriod);
    const target=Number(revTargets[adv]||0);
    const periodTargetAmt=periodTarget(target,period);
    const achievedPct=target>0?((booked/target)*100).toFixed(2):"0.00";
    const periodAchievedPct=periodTargetAmt>0?((periodBooked/periodTargetAmt)*100).toFixed(2):"0.00";
    return {name:adv,target,periodTarget:periodTargetAmt,booked,achievedPct,gap:booked-target,periodBooked,periodAchievedPct,periodGap:periodBooked-periodTargetAmt,inMonth,inWeek};
  });
  const rows=buildRevenueRowsForPeriod(selectedPeriod);

  const saveTarget=(name:string,amt:number)=>onSaveTarget(name,amt,revYear);
  const deleteTarget=(name:string)=>onDeleteTarget(name,revYear);

  const fm=(v:number)=>sym+(Math.abs(v)).toLocaleString("en-NG",{minimumFractionDigits:APP_DECIMALS,maximumFractionDigits:APP_DECIMALS});
  const signedFm=(v:number)=>`${v>=0?"+":"-"}${fm(Math.abs(v))}`;

  const exportExcel=async()=>{
    const XLS=await import("xlsx-js-style");
    const numFmt="#,##0.00";
    const border={top:{style:"thin",color:{rgb:"CCCCCC"}},bottom:{style:"thin",color:{rgb:"CCCCCC"}},left:{style:"thin",color:{rgb:"CCCCCC"}},right:{style:"thin",color:{rgb:"CCCCCC"}}};
    const hdrDark={font:{bold:true,sz:10,color:{rgb:"F5C97A"}},fill:{fgColor:{rgb:"2C3E50"}},border,alignment:{horizontal:"center",wrapText:true}};
    const hdrLeft={...hdrDark,alignment:{horizontal:"left"}};
    const numCell=(v:number,extra={})=>({v,t:"n",z:numFmt,s:{border,alignment:{horizontal:"right"},...extra}});
    const txt=(v:string,s={})=>({v,t:"s",s:{border,...s}});
    const pct=(v:any)=>({v:`${v}%`,t:"s",s:{border,alignment:{horizontal:"right"}}});
    {
      const exportCompanyName=settings.companyName||"MediaHub";
      const exportWb=XLS.utils.book_new();
      const sheetSpacer=[Array(7).fill({v:"",t:"s",s:{}})];
      const emptyMoneyCell={v:"-",t:"s",s:{border,alignment:{horizontal:"right"},font:{color:{rgb:"999999"}}}};
      const moneyOrDash=(v:number)=>v>0?numCell(v):emptyMoneyCell;
      const gapCell=(v:number)=>({v:signedFm(v),t:"s",s:{border,alignment:{horizontal:"right"},font:{bold:true,color:{rgb:v>=0?"1F5C1F":"A32D2D"}}}});
      const exportTotalStyle={font:{bold:true,sz:10,color:{rgb:"F5C97A"}},fill:{fgColor:{rgb:"2C3E50"}},border,alignment:{horizontal:"right"}};
      const safeSheetName=(name:string)=>String(name||"Sheet").replace(/[\\/?*\[\]:]/g," ").slice(0,31)||"Sheet";
      const appendSheet=(ws:any,name:string)=>{
        const base=safeSheetName(name);
        let finalName=base,idx=2;
        while(exportWb.SheetNames.includes(finalName)){
          const suffix=` ${idx++}`;
          finalName=base.slice(0,31-suffix.length)+suffix;
        }
        XLS.utils.book_append_sheet(exportWb,ws,finalName);
      };
      const sRowExport=(label:string,val:string,extra?:string)=>[
        {v:label,t:"s",s:{border,font:{sz:10}}},
        {v:"",t:"s",s:{border}},
        {v:val,t:"s",s:{border,alignment:{horizontal:"right"},font:{bold:true}}},
        {v:extra||"",t:"s",s:{border,alignment:{horizontal:"right"},font:{color:{rgb:"666666"}}}},
        {v:"",t:"s",s:{border}},
        {v:"",t:"s",s:{border}},
        {v:"",t:"s",s:{border}},
      ];
      const appendRevenueSheet=(period:any,sheetName:string)=>{
        const sheetPeriod={...period,days:period.days||periodDays(period.start,period.end)};
        const sheetMonthPeriod=getReportMonthPeriod(sheetPeriod);
        const sheetWeekPeriod=getReportWeekPeriod(sheetPeriod);
        const sheetRows=buildRevenueRowsForPeriod(sheetPeriod,sheetMonthPeriod,sheetWeekPeriod);
        const sheetBooked=sumRoValue(ros,(date:string)=>date>=sheetPeriod.start&&date<=sheetPeriod.end);
        const sheetTarget=periodTarget(totalTarget,sheetPeriod);
        const sheetGap=sheetBooked-sheetTarget;
        const sheetPct=sheetTarget>0?((sheetBooked/sheetTarget)*100).toFixed(2):0;
        const sheetBookedMonth=sumRoValue(ros,(date:string)=>date>=sheetMonthPeriod.start&&date<=sheetMonthPeriod.end);
        const sheetBookedWeek=sumRoValue(ros,(date:string)=>date>=sheetWeekPeriod.start&&date<=sheetWeekPeriod.end);
        const sheetMonthHeader=`BOOKED THIS MONTH (${sheetMonthPeriod.label.toUpperCase()})`;
        const sheetWeekHeader=`BOOKED THIS WEEK (${sheetWeekPeriod.label.toUpperCase()})`;
        const titleRow=[{v:`${exportCompanyName} - REVENUE TARGET REPORT ${revYear}`,t:"s",s:{font:{bold:true,sz:14,color:{rgb:"1A2D5A"}},alignment:{horizontal:"left"}}},...Array(6).fill({v:"",t:"s",s:{}})];
        const summaryHdr=[{v:"REVENUE SUMMARY",t:"s",s:{font:{bold:true,sz:10,color:{rgb:"FFFFFF"}},fill:{fgColor:{rgb:"1F3864"}},border,alignment:{horizontal:"left"}}},...Array(6).fill({v:"",t:"s",s:{fill:{fgColor:{rgb:"1F3864"}},border}})];
        const summaryRows=[
          sRowExport("Report Period",sheetPeriod.label),
          sRowExport("Period Dates",formatRangeLabel(sheetPeriod.start,sheetPeriod.end),`${sheetPeriod.days} days`),
          sRowExport(`Period Revenue Target (${sym})`,fm(sheetTarget)),
          sRowExport("Period Revenue Achieved",fm(sheetBooked),`${sheetPct}%`),
          sRowExport("Period Revenue Gap",signedFm(sheetGap)),
          sRowExport(`Total Annual Revenue Target (${sym})`,fm(totalTarget)),
          sRowExport("Total Annual Revenue Achieved",fm(totalBooked),`${annualPct}%`),
          sRowExport("Annual Revenue Gap",signedFm(annualGap)),
        ];
        const tableHdr=[
          {v:"ADVERTISERS",t:"s",s:hdrLeft},
          {v:"ANNUAL TARGET",t:"s",s:hdrDark},
          {v:"BOOKED SO FAR",t:"s",s:hdrDark},
          {v:"% ACHIEVED",t:"s",s:hdrDark},
          {v:"REVENUE GAP",t:"s",s:hdrDark},
          {v:sheetMonthHeader,t:"s",s:hdrDark},
          {v:sheetWeekHeader,t:"s",s:hdrDark},
        ];
        const dataRows=sheetRows.map(r=>[
          txt(r.name,{font:{bold:true}}),
          numCell(r.target),
          moneyOrDash(r.booked),
          pct(r.achievedPct),
          gapCell(r.gap),
          moneyOrDash(r.inMonth),
          moneyOrDash(r.inWeek),
        ]);
        const totalRow=[
          {v:"TOTALS",t:"s",s:{...exportTotalStyle,alignment:{horizontal:"left"}}},
          {v:totalTarget,t:"n",z:numFmt,s:exportTotalStyle},
          {v:totalBooked,t:"n",z:numFmt,s:exportTotalStyle},
          {v:`${annualPct}%`,t:"s",s:exportTotalStyle},
          {v:signedFm(annualGap),t:"s",s:{...exportTotalStyle,font:{bold:true,sz:10,color:{rgb:annualGap>=0?"90EE90":"FF9999"}}}},
          {v:sheetBookedMonth,t:"n",z:numFmt,s:exportTotalStyle},
          {v:sheetBookedWeek,t:"n",z:numFmt,s:exportTotalStyle},
        ];
        const sheetData=[titleRow,...sheetSpacer,summaryHdr,...summaryRows,...sheetSpacer,tableHdr,...dataRows,totalRow];
        const ws=XLS.utils.aoa_to_sheet(sheetData);
        ws["!cols"]=[{wch:36},{wch:18},{wch:18},{wch:18},{wch:16},{wch:20},{wch:18}];
        ws["!rows"]=[{hpt:24}];
        appendSheet(ws,sheetName);
      };

      appendRevenueSheet(selectedPeriod,"Revenue Target");
      if(rtExportWeeklySheets) selectedWeeklyPeriods.forEach((period:any,index:number)=>appendRevenueSheet(period,`Week ${index+1} ${formatShortPeriodDate(period.start)}-${formatShortPeriodDate(period.end)}`));
      const filePeriod=safeSheetName(selectedPeriod.label).replace(/\s+/g,"-").toLowerCase();
      XLS.writeFile(exportWb,`revenue-target-${revYear}-${filePeriod}.xlsx`);
    }

    // ── Title ───────────────────────────────────────────────────────────────

    // ── Summary section ─────────────────────────────────────────────────────

    // ── Table header ────────────────────────────────────────────────────────

    // ── Data rows ───────────────────────────────────────────────────────────

    // ── Totals row ──────────────────────────────────────────────────────────
  };
  const gapSpan=(v:number)=><span style={{color:v>=0?"#3B6D11":"#A32D2D",fontWeight:600}}>{v>=0?"+":"-"}{fm(Math.abs(v))}</span>;
  const pctBadge=(p:any)=><span style={{fontSize:11,color:"var(--text3)",marginLeft:8}}>{p}%</span>;
  const metricRow=(label:string,val:any)=>(
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 0",borderBottom:"1px solid var(--border-c)",fontSize:13}}>
      <span style={{color:"var(--text2)"}}>{label}</span>
      <span style={{textAlign:"right"}}>{val}</span>
    </div>
  );

  return(
    <div style={{display:"flex",flexDirection:"column",gap:16}}>

      {/* Year picker + Add advertiser */}
      <div className="card" style={{padding:"14px 16px"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",flexWrap:"wrap",gap:8,marginBottom:12}}>
          <div style={{fontSize:13,fontWeight:600}}>Revenue Targets — {revYear}</div>
          <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap",justifyContent:"flex-end"}}>
            <label style={{display:"flex",alignItems:"center",gap:6,fontSize:12,color:"var(--text2)",whiteSpace:"nowrap"}}>
              <input type="checkbox" checked={rtExportWeeklySheets} onChange={e=>setRtExportWeeklySheets(e.target.checked)}/>
              Weekly sheets
            </label>
            <button className="btn btn-primary btn-sm" onClick={exportExcel}>Export Excel</button>
          </div>
        </div>
        <div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"flex-end"}}>
          <div>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>Target Year</div>
            <input type="number" className="form-input" style={{width:90}} value={revYear}
              onChange={e=>canEdit&&setSettings((s:any)=>({...s,revYear:Number(e.target.value)}))} min={2020} max={2040} readOnly={!canEdit}/>
          </div>
          <div>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>Period</div>
            <select className="form-input" style={{width:140}} value={rtPeriod} onChange={e=>setRtPeriod(e.target.value)}>
              <option value="year">Full year</option>
              <option value="ytd">Year to date</option>
              <option value="quarter">Quarter</option>
              <option value="month">Month</option>
              <option value="week">Week</option>
              <option value="custom">Custom range</option>
            </select>
          </div>
          {rtPeriod==="quarter"&&(
            <div>
              <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>Quarter</div>
              <select className="form-input" style={{width:90}} value={rtPeriodQuarter} onChange={e=>setRtPeriodQuarter(e.target.value)}>
                {["Q1","Q2","Q3","Q4"].map(q=><option key={q} value={q}>{q}</option>)}
              </select>
            </div>
          )}
          {rtPeriod==="month"&&(
            <div>
              <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>Month</div>
              <input type="month" className="form-input" style={{width:150}} value={activeMonthKey} min={`${revYear}-01`} max={`${revYear}-12`} onChange={e=>setRtPeriodMonth(e.target.value)}/>
            </div>
          )}
          {rtPeriod==="week"&&(
            <div>
              <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>Week Date</div>
              <input type="date" className="form-input" style={{width:150}} value={activeWeekDate} min={yearStart} max={yearEnd} onChange={e=>setRtPeriodWeekDate(e.target.value)}/>
            </div>
          )}
          {rtPeriod==="custom"&&(<>
            <div>
              <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>From</div>
              <input type="date" className="form-input" style={{width:150}} value={activeCustomFrom} min={yearStart} max={yearEnd} onChange={e=>setRtPeriodFrom(e.target.value)}/>
            </div>
            <div>
              <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>To</div>
              <input type="date" className="form-input" style={{width:150}} value={activeCustomTo} min={yearStart} max={yearEnd} onChange={e=>setRtPeriodTo(e.target.value)}/>
            </div>
          </>)}
          {canEdit&&(<>
          <div style={{flex:1,minWidth:180}}>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>Advertiser / Agency</div>
            <input className="form-input" placeholder="e.g. TGI" value={rtNewAdv}
              onChange={e=>setRtNewAdv(e.target.value.toUpperCase())} style={{textTransform:"uppercase"}}/>
          </div>
          <div style={{width:160}}>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:4}}>Annual Target ({sym})</div>
            <input type="number" className="form-input" placeholder="0" value={rtNewTarget} onChange={e=>setRtNewTarget(e.target.value)}/>
          </div>
          <button className="btn btn-primary btn-sm" style={{height:36}} onClick={()=>{
            if(!rtNewAdv.trim()||!rtNewTarget)return;
            saveTarget(rtNewAdv.trim(),Number(rtNewTarget));
            setRtNewAdv("");setRtNewTarget("");
          }}>Add</button>
          </>)}
        </div>
      </div>

      {/* Callout cards */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,minWidth:0}}>
        {([
          {label:`${revYear} Annual Target`,value:fm(totalTarget),sub:"Full year",bg:"#FFF8E1",border:"#F5C97A",color:"#854F0B",bar:null},
          {label:"Period Target",value:fm(totalPeriodTarget),sub:selectedPeriod.label,bg:"#E6F1FB",border:"#185FA5",color:"#185FA5",bar:null},
          {label:"Booked in Period",value:fm(bookedInPeriod),sub:formatRangeLabel(selectedPeriod.start,selectedPeriod.end),bg:"#F5F0FF",border:"#534AB7",color:"#534AB7",bar:Math.min(Number(periodPct),100)},
          {label:"Period Gap",value:signedFm(periodGap),sub:`${periodPct}% achieved`,bg:periodGap>=0?"#EAF3DE":"#FCEBEB",border:periodGap>=0?"#3B6D11":"#A32D2D",color:periodGap>=0?"#3B6D11":"#A32D2D",bar:null},
        ] as any[]).map((c,i)=>(
          <div key={i} className="card" style={{padding:"14px 16px",background:c.bg,borderLeft:`4px solid ${c.border}`,minWidth:0,overflow:"hidden"}}>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:c.color,marginBottom:6,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{c.label}</div>
            <div style={{fontSize:18,fontWeight:800,color:c.color,wordBreak:"break-word",lineHeight:1.2}}>{c.value}</div>
            {c.sub&&<div style={{fontSize:11,color:c.color,marginTop:4,opacity:.8}}>{c.sub}</div>}
            {c.bar!=null&&<div style={{marginTop:8,height:6,background:"rgba(0,0,0,.08)",borderRadius:3}}><div style={{width:`${c.bar}%`,height:"100%",background:c.color,borderRadius:3}}/></div>}
          </div>
        ))}
      </div>

      {/* Summary KPIs */}
      <div className="card" style={{padding:"14px 16px"}}>
        <div style={{fontWeight:700,fontSize:11,textTransform:"uppercase",letterSpacing:".08em",color:"var(--text3)",marginBottom:12}}>Revenue Summary — {selectedPeriod.label}</div>
        {metricRow("Selected Period",<strong>{formatRangeLabel(selectedPeriod.start,selectedPeriod.end)}</strong>)}
        {metricRow(`Period Revenue Target (${sym})`,<strong>{fm(totalPeriodTarget)}</strong>)}
        {metricRow("Period Revenue Achieved",<><strong style={{color:periodGap>=0?"#3B6D11":"#185FA5"}}>{fm(bookedInPeriod)}</strong>{pctBadge(periodPct)}</>)}
        {metricRow("  - Period Revenue Gap",gapSpan(periodGap))}
        {metricRow(`Total Annual Revenue Target (${sym})`,<strong>{fm(totalTarget)}</strong>)}
        {metricRow(`Total Annual Revenue Achieved (JAN–DEC ${revYear})`,<><strong style={{color:annualGap>=0?"#3B6D11":"#185FA5"}}>{fm(totalBooked)}</strong>{pctBadge(annualPct)}</>)}
        {metricRow("  - Annual Revenue Gap",gapSpan(annualGap))}
        {metricRow("Total Revenue To Current Month — PROJ",<strong>{fm(monthProj)}</strong>)}
        {metricRow("Total Revenue To Current Month (Achieved)",<><strong>{fm(bookedToMonth)}</strong>{pctBadge(monthlyPct)}</>)}
        {metricRow("  - Monthly Revenue Gap",gapSpan(monthlyGap))}
        {metricRow(`Total Booked This Month (${reportMonthPeriod.label})`,<strong style={{color:"#534AB7"}}>{fm(bookedMonth)}</strong>)}
        {metricRow(`Total Booked This Week (${reportWeekPeriod.label})`,<strong style={{color:"#534AB7"}}>{fm(bookedWeek)}</strong>)}
        {metricRow(`EOQ Q1 Jan–Mar ${revYear} — Target`,<strong>{fm(q1Target)}</strong>)}
        {metricRow(`EOQ Q1 Jan–Mar ${revYear} — Achieved`,<><strong>{fm(q1Booked)}</strong>{pctBadge(q1Pct)}</>)}
        {metricRow("  - EOQ Q1 Gap",gapSpan(q1Gap))}
      </div>

      {renderPipeline?.({year:revYear,target:totalTarget,booked:totalBooked,fm})}

      {/* Advertiser breakdown table */}
      <div className="card" style={{padding:0,overflow:"auto"}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
          <thead>
            <tr style={{background:"#2C3E50"}}>
              {[...["ADVERTISERS","ANNUAL TARGET","BOOKED SO FAR","% ACHIEVED","REVENUE GAP",bookedMonthHeader,bookedWeekHeader],...(canEdit?[""]:[])] .map(h=>(
                <th key={h} style={{padding:"10px 12px",textAlign:h==="ADVERTISERS"?"left":"right",fontSize:10,fontWeight:700,letterSpacing:".06em",color:"#F5C97A",whiteSpace:"normal",lineHeight:1.2,position:"sticky",top:0,background:"#2C3E50",zIndex:2,minWidth:h.length>18?150:undefined}}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length===0&&<tr><td colSpan={canEdit?8:7} style={{padding:24,textAlign:"center",color:"var(--text3)"}}>No targets set.{canEdit?" Add an advertiser above.":""}</td></tr>}
            {rows.map((r,i)=>(
              <tr key={r.name} style={{background:i%2===0?"var(--bg)":"var(--bg3)"}}>
                <td style={{padding:"8px 12px",fontWeight:600,borderBottom:"1px solid var(--border-c)"}}>
                  {rtEditing===r.name
                    ?<input autoFocus className="form-input" style={{width:160,height:28,fontSize:12,textTransform:"uppercase"}} value={rtEditName} onChange={e=>setRtEditName(e.target.value.toUpperCase())}/>
                    :r.name}
                </td>
                <td style={{padding:"8px 12px",textAlign:"right",borderBottom:"1px solid var(--border-c)",fontWeight:600}}>
                  {rtEditing===r.name
                    ?<input type="number" className="form-input" style={{width:120,height:28,fontSize:12,textAlign:"right"}} value={rtEditAmt} onChange={e=>setRtEditAmt(e.target.value)}/>
                    :fm(r.target)}
                </td>
                <td style={{padding:"8px 12px",textAlign:"right",borderBottom:"1px solid var(--border-c)",color:r.booked>0?"#185FA5":"var(--text3)",fontWeight:r.booked>0?600:400}}>{r.booked>0?fm(r.booked):"—"}</td>
                <td style={{padding:"8px 12px",textAlign:"right",borderBottom:"1px solid var(--border-c)",fontWeight:700,color:Number(r.achievedPct)>=100?"#3B6D11":r.booked>0?"#534AB7":"var(--text3)"}}>{r.target>0?`${r.achievedPct}%`:"—"}</td>
                <td style={{padding:"8px 12px",textAlign:"right",borderBottom:"1px solid var(--border-c)",fontWeight:600,color:r.gap>=0?"#3B6D11":"#A32D2D"}}>{r.booked>0||r.target>0?signedFm(r.gap):"—"}</td>
                <td style={{padding:"8px 12px",textAlign:"right",borderBottom:"1px solid var(--border-c)",color:r.inMonth>0?"#534AB7":"var(--text3)",fontWeight:r.inMonth>0?600:400}}>{r.inMonth>0?fm(r.inMonth):"—"}</td>
                <td style={{padding:"8px 12px",textAlign:"right",borderBottom:"1px solid var(--border-c)",color:r.inWeek>0?"#3B6D11":"var(--text3)",fontWeight:r.inWeek>0?700:400}}>{r.inWeek>0?fm(r.inWeek):"—"}</td>
                {canEdit&&<td style={{padding:"8px 12px",borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>
                  {rtEditing===r.name?(
                    <div style={{display:"flex",gap:4}}>
                      <button className="btn btn-primary btn-sm" onClick={()=>{
                        const newName=rtEditName.trim()||r.name;
                        if(newName!==r.name) deleteTarget(r.name);
                        saveTarget(newName,Number(rtEditAmt));
                        setRtEditing(null);
                      }}>Save</button>
                      <button className="btn btn-ghost btn-sm" onClick={()=>setRtEditing(null)}>Cancel</button>
                    </div>
                  ):(
                    <div style={{display:"flex",gap:4}}>
                      <button className="btn btn-edit btn-sm" onClick={()=>{setRtEditing(r.name);setRtEditAmt(String(r.target));setRtEditName(r.name);}}>✎ Edit</button>
                      <button className="btn btn-ghost btn-sm" style={{color:"#A32D2D"}} onClick={()=>{if(confirm(`Remove ${r.name}?`))deleteTarget(r.name);}}>✕</button>
                    </div>
                  )}
                </td>}
              </tr>
            ))}
          </tbody>
          {rows.length>0&&(
            <tfoot>
              <tr style={{background:"#2C3E50"}}>
                <td style={{padding:"10px 12px",fontWeight:700,color:"#F5C97A",fontSize:11,textTransform:"uppercase",letterSpacing:".06em"}}>TOTALS</td>
                <td style={{padding:"10px 12px",textAlign:"right",fontWeight:800,color:"#F5C97A"}}>{fm(totalTarget)}</td>
                <td style={{padding:"10px 12px",textAlign:"right",fontWeight:800,color:"#F5C97A"}}>{fm(totalBooked)}</td>
                <td style={{padding:"10px 12px",textAlign:"right",fontWeight:800,color:"#F5C97A"}}>{annualPct}%</td>
                <td style={{padding:"10px 12px",textAlign:"right",fontWeight:800,color:annualGap>=0?"#90EE90":"#FF9999"}}>{signedFm(annualGap)}</td>
                <td style={{padding:"10px 12px",textAlign:"right",fontWeight:800,color:"#F5C97A"}}>{fm(bookedMonth)}</td>
                <td style={{padding:"10px 12px",textAlign:"right",fontWeight:800,color:"#F5C97A"}}>{fm(bookedWeek)}</td>
                {canEdit&&<td/>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
});

/* ═══ REPORTS ═══ */
const REPORT_MEDIA_BUY_FILTERS_KEY="mh_report_media_buy_filters";
function readReportMediaBuyFilters(){
  try{return JSON.parse(localStorage.getItem(REPORT_MEDIA_BUY_FILTERS_KEY)||"{}")||{};}catch{return{};}
}
const IMPORT_MONTHS:Record<string,string>={January:"01",February:"02",March:"03",April:"04",May:"05",June:"06",July:"07",August:"08",September:"09",October:"10",November:"11",December:"12"};

const ReportsPage = React.memo(function ReportsPage({mpos,receivables,payables,ros,clients,settings,setSettings,onOpenScheduleItem,workspaceId,onRefreshMpos,toast}){
  const filterSeed=useMemo(()=>readReportMediaBuyFilters(),[]);
  const [tab,setTab]=useState("media-buy");const [from,setFrom]=useState(filterSeed.from||"");const [to,setTo]=useState(filterSeed.to||"");
  const [trendWindow,setTrendWindow]=useState<string>("");
  const [agencySpendExpanded,setAgencySpendExpanded]=useState(false);
  const [clientTableExpanded,setClientTableExpanded]=useState(false);
  const [agencyTableExpanded,setAgencyTableExpanded]=useState(false);
  const [mbClient,setMbClient]=useState(filterSeed.mbClient||"");const [mbMpo,setMbMpo]=useState(filterSeed.mbMpo||"");
  const [mbMonth,setMbMonth]=useState(filterSeed.mbMonth||"");const [mbAgency,setMbAgency]=useState(filterSeed.mbAgency||"");
  const [reportPreview,setReportPreview]=useState<any>(null);
  const [importing,setImporting]=useState(false);
  const [importPreview,setImportPreview]=useState<{dbRows:any[],summary:any[]}|null>(null);
  const [importCreateRos,setImportCreateRos]=useState(true);
  const importInputRef=useRef<HTMLInputElement>(null);

  const handleImportRegister=async(e:React.ChangeEvent<HTMLInputElement>)=>{
    const file=e.target.files?.[0];
    if(!file)return;
    e.target.value="";
    if(!workspaceId){toast("No workspace — please reload and try again","error");return;}
    setImporting(true);
    try{
      const XLS=await import("xlsx-js-style");
      const buf=await file.arrayBuffer();
      const wb=(XLS as any).read(buf,{type:"array"});
      const TARGET_SHEETS=["2023 REGISTER","2024 REGISTER","2025 REGISTER"];
      const dbRows:any[]=[];
      TARGET_SHEETS.forEach(sheetName=>{
        const year=sheetName.slice(0,4);
        const ws=wb.Sheets[sheetName];
        if(!ws)return;
        const rows=(XLS as any).utils.sheet_to_json(ws,{header:1,defval:""});
        rows.forEach((row:any[])=>{
          const agency=String(row[1]||"").trim();
          const brand=String(row[2]||"").trim();
          const monthName=String(row[3]||"").trim();
          const duration=String(row[4]||"").trim();
          const spots=Number(row[5]);
          const rate=Number(row[6]);
          const rateNet=Number(row[7]);
          const total=Number(row[8]);
          if(!agency||!brand||!IMPORT_MONTHS[monthName]||!spots||!total||isNaN(spots)||agency.toLowerCase()==="agency")return;
          const monthNum=IMPORT_MONTHS[monthName];
          const lastDay=new Date(parseInt(year),parseInt(monthNum),0).getDate();
          // rateNet (row[7]) = rate × (1 - vol_disc%) × (1 - WHT%).
          // Back out the 5% WHT that the register already deducted so that
          // calcRoTotals can apply WHT once and only once.
          const REGISTER_WHT=0.05;
          // Pre-WHT net-per-spot, undone directly from the register's rateNet —
          // used as-is for the MPO amount so we don't round the derived
          // discount % and then re-multiply (that round-trip could drift the
          // final amount by a few naira vs. the original register figure).
          const preWhtNetPerSpot=rate>0?rateNet/(1-REGISTER_WHT):0;
          const discountPct=rate>0?Math.max(0,Math.round((1-preWhtNetPerSpot/rate)*10000)/100):0;
          const durNum=(String(duration).match(/(\d+)/)||["","30"])[1];
          // Compute gross/net from rate+discount (pre-WHT) so the MPO amount
          // is consistent with manually created MPOs. WHT is applied later by
          // calcRoTotals on the RO side — it must not be baked into the MPO.
          const mpoGross=spots*rate;
          const mpoNet=Math.round(spots*preWhtNetPerSpot*100)/100;
          dbRows.push({
            workspace_id:workspaceId,
            client:brand,agency,vendor:"Starlife",
            campaign:`${brand} - ${monthName} ${year}`,
            spots,rate,volume_discount:discountPct,agency_commission:0,
            amount:mpoNet,material_duration:durNum,
            start_date:`${year}-${monthNum}-01`,
            end_date:`${year}-${monthNum}-${String(lastDay).padStart(2,"0")}`,
            status:"completed",channel:"TV",currency:"NGN",
            exec_status:"completed",docs:[],extra_schedule_rows:[],
            gross:mpoGross,net:mpoNet,vat:0,total:mpoNet,vat_rate:0,
          });
        });
      });
      if(dbRows.length===0){toast("No valid register rows found in the selected file","error");return;}
      // Build per-year summary for the confirmation modal
      const sumMap:Record<string,{count:number,spots:number,value:number,months:Set<string>}>={};
      dbRows.forEach(r=>{
        const yr=(r.start_date||"").slice(0,4);
        if(!sumMap[yr])sumMap[yr]={count:0,spots:0,value:0,months:new Set()};
        sumMap[yr].count++;sumMap[yr].spots+=r.spots||0;sumMap[yr].value+=r.amount||0;
        sumMap[yr].months.add((r.start_date||"").slice(0,7));
      });
      const summary=Object.entries(sumMap).sort(([a],[b])=>a.localeCompare(b)).map(([year,d])=>({year,count:d.count,spots:d.spots,value:d.value,months:[...d.months].sort()}));
      setImportPreview({dbRows,summary});
    }catch(err:any){
      toast(`Parse failed: ${err?.message||"Unknown error"}`,"error");
    }finally{
      setImporting(false);
    }
  };
  const handleConfirmImport=async()=>{
    if(!importPreview||!workspaceId)return;
    const {dbRows}=importPreview;
    const existingStarlife=(mpos||[]).filter((m:any)=>m.vendor==="Starlife").length;
    if(existingStarlife>0&&!confirm(`${existingStarlife} Starlife records already exist. Import again and create duplicates?`)){setImportPreview(null);return;}
    setImportPreview(null);
    setImporting(true);
    try{
      const CHUNK=100;
      const insertedMpos:any[]=[];
      for(let i=0;i<dbRows.length;i+=CHUNK){
        const {data,error}=await supabase.from("mpos").insert(dbRows.slice(i,i+CHUNK)).select();
        if(error)throw new Error(error.message);
        if(data)insertedMpos.push(...data);
      }
      if(importCreateRos){
        const roSeqMap:Record<string,number>={};
        const roRows=insertedMpos.map(mpo=>{
          const yr=String(mpo.start_date||"").slice(0,4);
          const mo=String(mpo.start_date||"").slice(5,7);
          const yy=yr.slice(2);
          const prefix=(mpo.client||"GEN").replace(/\s+/g,"").slice(0,3).toUpperCase();
          const key=`${prefix}${yy}${mo}`;
          roSeqMap[key]=(roSeqMap[key]||0)+1;
          const roId=`RO-${prefix}-${yy}${mo}-${String(roSeqMap[key]).padStart(3,"0")}`;
          const daysInMonth=new Date(parseInt(yr),parseInt(mo),0).getDate();
          const spotsPerDay=Math.floor((mpo.spots||0)/daysInMonth);
          const rem=(mpo.spots||0)%daysInMonth;
          const schedule=Array.from({length:daysInMonth},(_,d)=>({
            date:`${yr}-${mo}-${String(d+1).padStart(2,"0")}`,
            spots:spotsPerDay+(d===daysInMonth-1?rem:0),
            rate:mpo.rate||0,timeSlot:"",programme:"",
            materialDuration:String(mpo.material_duration||"30"),materialTitle:"",
          })).filter(e=>e.spots>0);
          return{
            id:roId,workspace_id:workspaceId,mpo_id:mpo.id,
            client:mpo.client,vendor:mpo.vendor,campaign:mpo.campaign,
            channel:mpo.channel||"TV",
            start_date:mpo.start_date,end_date:mpo.end_date,
            status:"executed",currency:mpo.currency||"NGN",
            rate:mpo.rate||0,time_slot:"",programme:"",
            material_duration:String(mpo.material_duration||"30"),material_title:"",
            campaign_month:`${yr}-${mo}`,
            volume_discount:mpo.volume_discount||0,agency_commission:0,
            schedule,extra_schedule_rows:[],docs:[],
          };
        });
        for(let i=0;i<roRows.length;i+=CHUNK){
          const {error}=await supabase.from("ros").insert(roRows.slice(i,i+CHUNK));
          if(error)throw new Error(`RO insert failed: ${error.message}`);
        }
        toast(`Imported ${insertedMpos.length} MPOs + ${roRows.length} ROs from Starlife Register`);
      }else{
        toast(`Imported ${insertedMpos.length} MPOs from Starlife Register`);
      }
      onRefreshMpos?.();
    }catch(err:any){
      toast(`Import failed: ${err?.message||"Unknown error"}`,"error");
    }finally{
      setImporting(false);
    }
  };
  const dCcy=settings.defaultCurrency||"NGN";const sym=CURRENCIES[dCcy]?.symbol||"₦";
  const taxRate=Number(settings.taxRate)||7.5;
  const whtRate=Number(settings.whtRate)||5;
  const agencyName=settings.companyName||"MediaHub";
  useEffect(()=>{
    try{localStorage.setItem(REPORT_MEDIA_BUY_FILTERS_KEY,JSON.stringify({from,to,mbClient,mbMpo,mbMonth,mbAgency}));}catch{}
  },[from,to,mbClient,mbMpo,mbMonth,mbAgency]);
  const hasMediaBuyFilters=!!(from||to||mbClient||mbMpo||mbMonth||mbAgency);
  const clearMediaBuyFilters=()=>{setFrom("");setTo("");setMbClient("");setMbMpo("");setMbMonth("");setMbAgency("");};
  const reportIdLink=(label:string,onClick:any)=>(
    <button type="button" onClick={onClick} style={{background:"transparent",border:0,padding:0,color:"var(--brand)",font:"inherit",fontFamily:"monospace",fontWeight:800,cursor:"pointer",textDecoration:"underline",textUnderlineOffset:3}}>
      {label}
    </button>
  );
  const openReportPreview=(type:string,id:string)=>{
    const item=type==="ro"?(ros||[]).find((r:any)=>r.id===id):(mpos||[]).find((m:any)=>m.id===id);
    if(item)setReportPreview({type,item});
  };
  const previewRow=(label:string,value:any)=>(
    <div style={{display:"flex",justifyContent:"space-between",gap:16,padding:"8px 0",borderBottom:"1px solid var(--border-c)",fontSize:13}}>
      <span style={{color:"var(--text2)"}}>{label}</span>
      <span style={{fontWeight:600,textAlign:"right"}}>{value||"—"}</span>
    </div>
  );
  // fM/getMpoReportValueInRange respect the from/to period filter — used by the
  // By Client, By Agency and By Channel tabs. The Summary tab intentionally
  // shows all-time totals and computes its own unfiltered figures below.
  const fM=mpos.filter(m=>mpoHasScheduleActivityInRange(m,from,to));
  const getMpoReportValueInRange=(m:any)=>{
    const rows=getMpoScheduleRowsInRange(m,from,to);
    const totals=calcMpoTotals(rows,m.vatRate||taxRate);
    if(!from&&!to) return convertAmt(totals.total>0?totals.total:(Number(m.amount)||0),m.currency||"NGN",dCcy);
    return convertAmt(totals.total,m.currency||"NGN",dCcy);
  };
  const lR=receivables.map(r=>({...r,status:computeStatus(r)})).filter(r=>(!from||r.due>=from)&&(!to||r.due<=to));
  const lP=payables.map(p=>({...p,status:computeStatus(p)})).filter(p=>(!from||p.due>=from)&&(!to||p.due<=to));
  const tB=lR.reduce((a,r)=>a+convertAmt(r.amount,r.currency||"NGN",dCcy),0);
  const tPd=lR.reduce((a,r)=>a+convertAmt(r.paid,r.currency||"NGN",dCcy),0);
  const cPct=tB>0?Math.round(tPd/tB*100):0;
  const cSpend=Object.values(fM.reduce((acc,m)=>{const k=m.client||"Unassigned";acc[k]=acc[k]||{name:k,amount:0};acc[k].amount+=getMpoReportValueInRange(m);return acc;},{})).sort((a,b)=>b.amount-a.amount);
  const sDist=[{label:"Active",value:fM.filter(m=>m.status==="active").length,color:"#3B6D11"},{label:"Pending",value:fM.filter(m=>m.status==="pending").length,color:"#854F0B"},{label:"Completed",value:fM.filter(m=>m.status==="completed").length,color:"#185FA5"}].filter(d=>d.value>0);
  const rDonut=[{label:"Collected",value:tPd,color:"#3B6D11"},{label:"Outstanding",value:Math.max(0,tB-tPd),color:"#A32D2D"}].filter(d=>d.value>0);
  const reportColors=["#534AB7","#185FA5","#3B6D11","#854F0B","#D85A30","#2F6F73"];
  const reportMoney=(value:number)=>fmtK(Number(value)||0,sym);
  const resolveClientAgency=(clientName:string,fallback:any="")=>{
    const registeredAgency=(clients||[]).find((c:any)=>c.type==="Agency"&&(c.brands||[]).some((b:any)=>b.name===clientName));
    return registeredAgency?.name||fallback||agencyName;
  };
  const reportDateFilter=useMemo(()=>(from||to)?(date:string)=>(!from||date>=from)&&(!to||date<=to):null,[from,to]);
  const reportRos=(ros||[]).filter((ro:any)=>roHasScheduleActivityInRange(ro,reportDateFilter));
  const getMpoReportValue=(m:any)=>{
    const totals=calcMpoTotals(getMpoScheduleRows(m),m.vatRate||taxRate);
    return convertAmt(totals.total>0?totals.total:(Number(m.amount)||0),m.currency||"NGN",dCcy);
  };

  // ── Media Buy rows (one row per RO) ──────────────────────────────────────────
  // from/to are day-level and a single RO's schedule can span multiple calendar
  // months (extra schedule rows each carry their own month), so ro.start/ro.end
  // — which only reflect the RO's primary month — can't be used to decide
  // inclusion or to size the totals. Filter/sum by the actual per-day schedule
  // entries instead, so a Jan-Sep filter only counts the Jan-Sep portion.
  const mbRows=useMemo(()=>{
    return (ros||[]).filter(ro=>{
      if(mbClient&&ro.client!==mbClient) return false;
      if(mbMpo&&ro.mpoId!==mbMpo) return false;
      if(mbMonth&&(ro.campaignMonth||ro.start?.slice(0,7))!==mbMonth) return false;
      if(!roHasScheduleActivityInRange(ro,reportDateFilter)) return false;
      return true;
    }).map(ro=>{
      const mpo=mpos.find(m=>m.id===ro.mpoId)||null;
      if(mbAgency&&(mpo?.agency||"")!==mbAgency) return null;
      const totalSpots=sumRoScheduleSpots(ro,reportDateFilter);
      // Use calcRoTotals for all amounts — consistent with the RO detail view and PDF
      const rTotals=calcRoTotals(ro,whtRate,reportDateFilter);
      const {gross,netTotal,amountPayable}=rTotals;
      const vatMult=1+(taxRate/100);
      // Base VAT on netTotal (after vol discount + agency comm) — not raw gross
      // ROs without discounts: netTotal === gross, so result is unchanged for them
      const roAmtLessVat=netTotal;
      const roAmtInclVat=netTotal*vatMult;
      const mpoAmtInclVat=mpo?mpo.amount*vatMult:0;
      const monthLabel=ro.campaignMonth?new Date(ro.campaignMonth+"-01T12:00:00").toLocaleDateString("en-NG",{month:"long",year:"numeric"}):"—";
      const agencyForRo=resolveClientAgency(ro.client,mpo?.agency||agencyName);
      return {ro,mpo,totalSpots,gross,roAmtLessVat,roAmtInclVat,mpoAmtInclVat,netAfterWht:amountPayable,monthLabel,agencyForRo};
    }).filter(Boolean);
  },[ros,mpos,clients,mbClient,mbMpo,mbMonth,mbAgency,reportDateFilter,whtRate,taxRate,agencyName]);

  const mbClients=[...new Set((ros||[]).map(r=>r.client))].sort();
  const mbMpos=[...new Set((ros||[]).filter(r=>r.mpoId).map(r=>r.mpoId))].sort();
  const clientReportRows=Object.values((()=>{
    const acc:any={};
    const rowFor=(name:any)=>{
      const key=name||"Unassigned";
      if(!acc[key]) acc[key]={name:key,mpoValue:0,roValue:0,mpoCount:0,roCount:0,mpoSpots:0,roSpots:0,billed:0,paid:0,outstanding:0,campaigns:new Set(),vendors:new Set(),agencies:new Set()};
      return acc[key];
    };
    fM.forEach((m:any)=>{
      const row=rowFor(m.client);
      const schedules=getMpoScheduleRowsInRange(m,from,to);
      const totals=calcMpoTotals(schedules,m.vatRate||taxRate);
      row.mpoValue+=getMpoReportValueInRange(m);
      row.mpoCount+=1;
      row.mpoSpots+=totals.spots;
      if(m.campaign) row.campaigns.add(m.campaign);
      if(m.vendor) row.vendors.add(m.vendor);
      row.agencies.add(resolveClientAgency(m.client,m.agency));
    });
    reportRos.forEach((ro:any)=>{
      const row=rowFor(ro.client);
      const mpo=mpos.find((m:any)=>m.id===ro.mpoId);
      row.roValue+=convertAmt(calcRoTotals(ro,whtRate,reportDateFilter).amountPayable,ro.currency||"NGN",dCcy);
      row.roCount+=1;
      row.roSpots+=sumRoScheduleSpots(ro,reportDateFilter);
      if(ro.campaign) row.campaigns.add(ro.campaign);
      if(ro.vendor) row.vendors.add(ro.vendor);
      row.agencies.add(resolveClientAgency(ro.client,mpo?.agency));
    });
    lR.forEach((r:any)=>{
      const row=rowFor(r.client);
      row.billed+=convertAmt(r.amount,r.currency||"NGN",dCcy);
      row.paid+=convertAmt(r.paid,r.currency||"NGN",dCcy);
      row.outstanding+=convertAmt((Number(r.amount)||0)-(Number(r.paid)||0),r.currency||"NGN",dCcy);
    });
    return acc;
  })()).map((row:any)=>({...row,campaigns:row.campaigns.size,vendors:row.vendors.size,agencies:[...row.agencies].filter(Boolean).join(", ")})).sort((a:any,b:any)=>b.mpoValue-a.mpoValue||b.roValue-a.roValue);
  const agencyReportRows=Object.values((()=>{
    const acc:any={};
    const rowFor=(name:any)=>{
      const key=name||agencyName||"(No Agency)";
      if(!acc[key]) acc[key]={name:key,mpoValue:0,roValue:0,mpoCount:0,roCount:0,clients:new Set(),campaigns:new Set(),vendors:new Set(),spots:0};
      return acc[key];
    };
    fM.forEach((m:any)=>{
      const row=rowFor(resolveClientAgency(m.client,m.agency));
      const schedules=getMpoScheduleRowsInRange(m,from,to);
      const totals=calcMpoTotals(schedules,m.vatRate||taxRate);
      row.mpoValue+=getMpoReportValueInRange(m);
      row.mpoCount+=1;
      row.spots+=totals.spots;
      if(m.client) row.clients.add(m.client);
      if(m.campaign) row.campaigns.add(m.campaign);
      if(m.vendor) row.vendors.add(m.vendor);
    });
    reportRos.forEach((ro:any)=>{
      const mpo=mpos.find((m:any)=>m.id===ro.mpoId);
      const row=rowFor(resolveClientAgency(ro.client,mpo?.agency));
      row.roValue+=convertAmt(calcRoTotals(ro,whtRate,reportDateFilter).amountPayable,ro.currency||"NGN",dCcy);
      row.roCount+=1;
      row.spots+=sumRoScheduleSpots(ro,reportDateFilter);
      if(ro.client) row.clients.add(ro.client);
      if(ro.campaign) row.campaigns.add(ro.campaign);
      if(ro.vendor) row.vendors.add(ro.vendor);
    });
    return acc;
  })()).map((row:any)=>({...row,clients:row.clients.size,campaigns:row.campaigns.size,vendors:row.vendors.size})).sort((a:any,b:any)=>b.mpoValue-a.mpoValue||b.roValue-a.roValue);

  const exportExcel=async()=>{
    const XLS=await import("xlsx-js-style");
    if(tab==="media-buy"){
      // ── helpers ──────────────────────────────────────────────────────────────
      const COLS=13;
      const numFmt="#,##0.00";
      const border={top:{style:"thin",color:{rgb:"BBBBBB"}},bottom:{style:"thin",color:{rgb:"BBBBBB"}},left:{style:"thin",color:{rgb:"BBBBBB"}},right:{style:"thin",color:{rgb:"BBBBBB"}}};
      const cell=(v,s={})=>({v,t:typeof v==="number"?"n":"s",...(s as any)});
      const num=(v,extra={})=>({v,t:"n",z:numFmt,s:{border,alignment:{horizontal:"right"},...extra}});

      // ── title ─────────────────────────────────────────────────────────────────
      // Build a period label from the filtered rows (first month found)
      const periodLabel=mbRows.length?mbRows[0].monthLabel.toUpperCase():"";
      const mbCompanyName=(settings as any)?.companyName||"MediaHub";
      const mbTagline=(settings as any)?.tagline||"Media Agency · Lagos, Nigeria";
      const logoRow=[{v:mbCompanyName,t:"s",s:{font:{bold:true,sz:15,color:{rgb:"1A2D5A"}},alignment:{horizontal:"left"}}},...Array(6).fill({v:"",t:"s",s:{}}),{v:mbTagline,t:"s",s:{font:{sz:9,italic:true,color:{rgb:"999999"}},alignment:{horizontal:"right"}}},...Array(COLS-8).fill({v:"",t:"s",s:{}})];
      const title=`${agencyName.toUpperCase()} MEDIA BUY REPORT — ${periodLabel}`;
      const titleCell={v:title,t:"s",s:{font:{bold:true,sz:13},alignment:{horizontal:"center",vertical:"center"},fill:{fgColor:{rgb:"FFFFFF"}}}};

      // ── column headers ────────────────────────────────────────────────────────
      const HEADERS=["Month","Agency Name","Client Name","Brand Name","Media Order Number","RO Number","Material Duration","MPO Amt (incl VAT)","RO Amt (incl VAT)","RO Amt less VAT","Net Amount less WHT NGN","Nos of Spot","Rate Per Spot"];
      const hdrStyle=(isYellow=false)=>({font:{bold:true,sz:10},fill:{fgColor:{rgb:isYellow?"FFFF00":"DCE6F1"}},border,alignment:{horizontal:"center",wrapText:true}});
      const hdrRow=HEADERS.map((h,i)=>({v:h,t:"s",s:hdrStyle(i===7)}));

      // ── data rows ─────────────────────────────────────────────────────────────
      const dataRows=mbRows.map(({ro,mpo,totalSpots,gross,roAmtLessVat,roAmtInclVat,mpoAmtInclVat,netAfterWht,monthLabel,agencyForRo})=>[
        cell(monthLabel,{s:{border,alignment:{horizontal:"center"}}}),
        cell(agencyForRo,{s:{border}}),
        cell(ro.client,{s:{border}}),
        cell(ro.campaign,{s:{border}}),
        cell(shortId(ro.mpoId)||"—",{s:{border,font:{name:"Courier New",sz:9}}}),
        cell(ro.id,{s:{border,font:{name:"Courier New",sz:9}}}),
        cell([...new Set(getRoVisibleScheduleRows(ro).map((row:any)=>displayRoMaterialDuration(row.materialDuration)).filter(Boolean))].join(" / ")||displayRoMaterialDuration(ro.materialDuration||mpo?.materialDuration),{s:{border}}),
        num(mpoAmtInclVat,{s:{border,fill:{fgColor:{rgb:"FFFF00"}},font:{bold:true},alignment:{horizontal:"right"},z:numFmt}}),
        num(roAmtInclVat),
        num(roAmtLessVat),
        num(netAfterWht,{s:{border,font:{bold:true,color:{rgb:"1F5C1F"}},alignment:{horizontal:"right"},z:numFmt}}),
        {v:totalSpots,t:"n",s:{border,alignment:{horizontal:"center"},font:{bold:true}}},
        num(totalSpots>0?netAfterWht/totalSpots:0),
      ]);

      // ── totals ────────────────────────────────────────────────────────────────
      const totMpoVat=mbRows.reduce((a,r)=>a+r.mpoAmtInclVat,0);
      const totRoVat=mbRows.reduce((a,r)=>a+r.roAmtInclVat,0);
      const totRoLessVat=mbRows.reduce((a,r)=>a+r.roAmtLessVat,0);
      const totNet=mbRows.reduce((a,r)=>a+r.netAfterWht,0);
      const totSpots=mbRows.reduce((a,r)=>a+r.totalSpots,0);
      const totStyle={font:{bold:true,sz:10},fill:{fgColor:{rgb:"E8E8E8"}},border};
      const totRow=[
        {v:"",t:"s",s:totStyle},{v:"",t:"s",s:totStyle},{v:"",t:"s",s:totStyle},
        {v:"",t:"s",s:totStyle},{v:"",t:"s",s:totStyle},{v:"",t:"s",s:totStyle},
        {v:"TOTALS",t:"s",s:{...totStyle,alignment:{horizontal:"right"}}},
        {v:totMpoVat,t:"n",z:numFmt,s:{...totStyle,fill:{fgColor:{rgb:"FFFF00"}},alignment:{horizontal:"right"}}},
        {v:totRoVat,t:"n",z:numFmt,s:{...totStyle,alignment:{horizontal:"right"}}},
        {v:totRoLessVat,t:"n",z:numFmt,s:{...totStyle,alignment:{horizontal:"right"}}},
        {v:totNet,t:"n",z:numFmt,s:{...totStyle,font:{bold:true,color:{rgb:"1F5C1F"}},alignment:{horizontal:"right"}}},
        {v:totSpots,t:"n",s:{...totStyle,alignment:{horizontal:"center"}}},
        {v:totSpots>0?totNet/totSpots:0,t:"n",z:numFmt,s:{...totStyle,alignment:{horizontal:"right"}}},
      ];

      // ── assemble sheet ────────────────────────────────────────────────────────
      const sheetData=[logoRow,[titleCell,...Array(COLS-1).fill({v:"",t:"s"})],hdrRow,...dataRows,totRow];
      const ws=XLS.utils.aoa_to_sheet(sheetData);

      // Merge title across all columns (rows 0 and 1)
      ws["!merges"]=[{s:{r:1,c:0},e:{r:1,c:COLS-1}}];

      // Column widths
      ws["!cols"]=[{wch:12},{wch:16},{wch:20},{wch:18},{wch:22},{wch:16},{wch:20},{wch:16},{wch:16},{wch:16},{wch:22},{wch:10},{wch:14}];

      // Row heights: logo row + title row taller
      ws["!rows"]=[{hpt:22},{hpt:24},{hpt:32}];

      const wb=XLS.utils.book_new();
      XLS.utils.book_append_sheet(wb,ws,"Media Buy");
      XLS.writeFile(wb,"media-buy-report.xlsx");
      return;
    }
    // ── other tabs: plain CSV ─────────────────────────────────────────────────
    let rows:any[];
    if(tab==="by-client"){
      rows=[["Client","MPO Value","RO Value","MPOs","ROs","MPO Spots","RO Spots","Campaigns","Vendors","Agencies","Billed","Paid","Outstanding"],...clientReportRows.map((c:any)=>[c.name,c.mpoValue,c.roValue,c.mpoCount,c.roCount,c.mpoSpots,c.roSpots,c.campaigns,c.vendors,c.agencies,c.billed,c.paid,c.outstanding])];
    }else if(tab==="by-agency"){
      rows=[["Agency","MPO Value","RO Value","MPOs","ROs","Clients","Campaigns","Vendors","Spots"],...agencyReportRows.map((a:any)=>[a.name,a.mpoValue,a.roValue,a.mpoCount,a.roCount,a.clients,a.campaigns,a.vendors,a.spots])];
    }else{
      rows=[["Type","ID","Party","MPO","Amount","Currency","Paid","Balance","Due","Status"],...lR.map(r=>["Rec",r.id,r.client,r.mpo,r.amount,r.currency||"NGN",r.paid,r.amount-r.paid,r.due,r.status]),...lP.map(p=>["Pay",p.id,p.vendor,p.mpo,p.amount,p.currency||"NGN",p.paid,p.amount-p.paid,p.due,p.status])];
    }
    const csv=rows.map(r=>r.map(c=>`"${c}"`).join(",")).join("\n");
    const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);a.download="report.csv";a.click();
  };

  const TABS=["media-buy","summary","trend","by-client","by-agency","by-channel","cash-flow"];
  const TAB_LABELS={"media-buy":"Media Buy","summary":"Summary","trend":"Trend","by-client":"By Client","by-agency":"By Agency","by-channel":"By Channel","cash-flow":"Cash Flow"};

  return(
    <div>
      {reportPreview&&(
        <Modal title={reportPreview.type==="ro"?`${reportPreview.item.id} — RO Overview`:`${reportPreview.item.id} — MPO Overview`} onClose={()=>setReportPreview(null)}>
          {reportPreview.type==="ro"?(()=>{
            const ro=reportPreview.item;
            const mpo=mpos.find(m=>m.id===ro.mpoId);
            const totals=calcRoTotals(ro,whtRate);
            const ccySym=CURRENCIES[ro.currency||"NGN"]?.symbol||sym;
            const totalSpots=sumRoScheduleSpots(ro);
            const displayMoney=(value:number)=>`${ccySym}${Number(value||0).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}`;
            const baseRate=totalSpots>0?totals.gross/totalSpots:readRoNumber(ro.rate,0);
            const payableRate=totalSpots>0?totals.amountPayable/totalSpots:getRoDiscountedRate(baseRate,ro,whtRate);
            const distinctRoRates=[...new Set(getRoVisibleScheduleRows(ro).map((row:any)=>readRoNumber(row.rate,readRoNumber(ro.rate,0))).filter((r:number)=>r>0))];
            const enteredRoRateLabel=distinctRoRates.length?distinctRoRates.map(r=>displayMoney(r)).join(" / "):displayMoney(readRoNumber(ro.rate,0));
            return(
              <div>
                <div style={{display:"flex",gap:8,alignItems:"center",marginBottom:10,flexWrap:"wrap"}}>
                  <span style={{fontSize:11,padding:"3px 10px",borderRadius:20,fontWeight:800,textTransform:"uppercase",background:RO_STATUS_BG[ro.status]||"#f0f0f0",color:RO_STATUS_COLOR[ro.status]||"#888"}}>{ro.status}</span>
                  <span className="rate-tag">{ro.channel||"RO"}</span>
                </div>
                {previewRow("Client",ro.client)}
                {previewRow("Vendor",ro.vendor)}
                {previewRow("Campaign",ro.campaign)}
                {previewRow("Linked MPO",ro.mpoId?shortId(ro.mpoId):"—")}
                {previewRow("Period",`${ro.start||"—"} → ${ro.end||"—"}`)}
                {previewRow("Schedule Month",campaignMonth(ro.campaignMonth||ro.start))}
                {previewRow("Total Spots",totalSpots)}
                {previewRow("Entered Rate / Spot",enteredRoRateLabel)}
                {previewRow("Average Rate / Spot",displayMoney(baseRate))}
                {previewRow("Volume Discount",`${totals.volumeDiscountPct}% (${displayMoney(totals.volumeDiscountAmount)})`)}
                {previewRow("Agency Commission",`${totals.agencyCommissionPct}% (${displayMoney(totals.agencyCommissionAmount)})`)}
                {previewRow("WHT Applied",`${totals.whtPct}% (${displayMoney(totals.whtAmount)})`)}
                {previewRow("Avg. Payable Rate / Spot",displayMoney(payableRate))}
                {previewRow("Gross Value",displayMoney(totals.gross))}
                {previewRow("Net After Discounts",displayMoney(totals.netTotal))}
                {previewRow("Amount Payable",displayMoney(totals.amountPayable))}
                {previewRow("Material / Duration",[...new Set(getRoVisibleScheduleRows(ro).map((row:any)=>displayRoMaterialDuration(row.materialDuration)).filter(Boolean))].join(" / ")||displayRoMaterialDuration(ro.materialDuration||mpo?.materialDuration))}
                <div style={{display:"flex",gap:8,justifyContent:"flex-end",marginTop:16,flexWrap:"wrap"}}>
                  <button className="btn btn-sm btn-ghost" onClick={()=>printROCalendarLegacy(ro,settings||{})}>PDF</button>
                  <button className="btn btn-sm btn-ghost" onClick={()=>exportROExcel(ro,settings||{})}>Excel</button>
                  <button className="btn btn-sm btn-primary" onClick={()=>{setReportPreview(null);onOpenScheduleItem?.("ro",ro.id,"edit");}}>Edit in Scheduling</button>
                </div>
              </div>
            );
          })():(()=>{
            const mpo=reportPreview.item;
            const rows=getMpoScheduleRows(mpo);
            const totals=calcMpoTotals(rows,mpo.vatRate||taxRate);
            const ccySym=CURRENCIES[mpo.currency||"NGN"]?.symbol||sym;
            const displayMoney=(value:number)=>`${ccySym}${Number(value||0).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}`;
            const baseRate=totals.spots>0?totals.gross/totals.spots:readRoNumber(mpo.rate,0);
            const netRate=totals.spots>0?totals.net/totals.spots:0;
            const distinctMpoRates=[...new Set(rows.map((row:any)=>Number(row.rate)||0).filter((r:number)=>r>0))];
            const enteredMpoRateLabel=distinctMpoRates.length?distinctMpoRates.map(r=>displayMoney(r)).join(" / "):displayMoney(readRoNumber(mpo.rate,0));
            const discountPcts=[...new Set(rows.map((row:any)=>Number(row.discount)||0))].join(" / ");
            const agencyPcts=[...new Set(rows.map((row:any)=>Number(row.agencyCommission)||0))].join(" / ");
            const materialDurations=[...new Set(rows.map((row:any)=>`${Number(row.materialDuration||30)}s`))].join(" / ");
            return(
              <div>
                <div style={{display:"flex",gap:8,alignItems:"center",marginBottom:10,flexWrap:"wrap"}}>
                  <SBadge s={mpo.status}/>
                  <span className="rate-tag">{mpo.channel||"MPO"}</span>
                </div>
                {previewRow("Agency",mpo.agency)}
                {previewRow("Brand",mpo.client)}
                {previewRow("Vendor",mpo.vendor)}
                {previewRow("Campaign",mpo.campaign)}
                {previewRow("Period",`${mpo.start||"—"} → ${mpo.end||"—"}`)}
                {previewRow("Material Duration",materialDurations)}
                {previewRow("Total Spots",totals.spots)}
                {previewRow("Entered Rate / Spot",enteredMpoRateLabel)}
                {previewRow("Average Rate / Spot",displayMoney(baseRate))}
                {previewRow("Volume Discount",`${discountPcts||0}% (${displayMoney(totals.discountAmount)})`)}
                {previewRow("Agency Commission",`${agencyPcts||0}% (${displayMoney(totals.agencyCommissionAmount)})`)}
                {previewRow("WHT Applied","Not applied to MPO")}
                {previewRow("Avg. Net Rate / Spot",displayMoney(netRate))}
                {previewRow("Gross Value",displayMoney(totals.gross))}
                {previewRow("Net After Discounts",displayMoney(totals.net))}
                {previewRow(`VAT (${mpo.vatRate||taxRate}%)`,displayMoney(totals.vat))}
                {previewRow("Net Value",displayMoney(totals.total))}
                <div style={{display:"flex",gap:8,justifyContent:"flex-end",marginTop:16,flexWrap:"wrap"}}>
                  <button className="btn btn-sm btn-ghost" onClick={()=>printMPO(mpo,settings||{})}>PDF</button>
                  <button className="btn btn-sm btn-primary" onClick={()=>{setReportPreview(null);onOpenScheduleItem?.("mpo",mpo.id,"edit");}}>Edit in Scheduling</button>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* ── Import confirmation modal ── */}
      {importPreview&&(
        <Modal title="Import Starlife Register" onClose={()=>setImportPreview(null)}>
          <div style={{fontSize:13,color:"var(--text2)",marginBottom:14}}>
            Review the records parsed from your file. Nothing is saved until you click <strong>Confirm Import</strong>.
          </div>
          <div style={{overflowX:"auto",marginBottom:16}}>
            <table style={{width:"100%",fontSize:12,borderCollapse:"collapse"}}>
              <thead>
                <tr style={{borderBottom:"1px solid var(--border)"}}>
                  {["Year","MPOs","Months covered","Total Spots","Total Value (₦)"].map(h=>(
                    <th key={h} style={{padding:"6px 12px",textAlign:"left",color:"var(--text3)",fontWeight:500,whiteSpace:"nowrap"}}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {importPreview.summary.map(s=>(
                  <tr key={s.year} style={{borderBottom:"1px solid var(--border-c)"}}>
                    <td style={{padding:"8px 12px",fontWeight:700,color:"var(--brand)"}}>{s.year}</td>
                    <td style={{padding:"8px 12px",fontWeight:600}}>{s.count}</td>
                    <td style={{padding:"8px 12px",color:"var(--text2)",fontSize:11}}>{s.months.map((m:string)=>new Date(m+"-01T12:00:00").toLocaleDateString("en-NG",{month:"short"})).join(", ")}</td>
                    <td style={{padding:"8px 12px"}}>{s.spots.toLocaleString()}</td>
                    <td style={{padding:"8px 12px",fontWeight:600}}>{s.value.toLocaleString("en",{maximumFractionDigits:0})}</td>
                  </tr>
                ))}
                <tr style={{borderTop:"2px solid var(--border)",background:"var(--bg1,#111)"}}>
                  <td style={{padding:"8px 12px",fontWeight:700}}>Total</td>
                  <td style={{padding:"8px 12px",fontWeight:700}}>{importPreview.dbRows.length}</td>
                  <td style={{padding:"8px 12px"}}></td>
                  <td style={{padding:"8px 12px",fontWeight:700}}>{importPreview.summary.reduce((a:number,s:any)=>a+s.spots,0).toLocaleString()}</td>
                  <td style={{padding:"8px 12px",fontWeight:700}}>{importPreview.summary.reduce((a:number,s:any)=>a+s.value,0).toLocaleString("en",{maximumFractionDigits:0})}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <label style={{display:"flex",alignItems:"center",gap:10,fontSize:13,cursor:"pointer",padding:"10px 14px",borderRadius:8,border:"1px solid var(--border)",background:"var(--bg2,#1a1a2e)",marginBottom:20}}>
            <input type="checkbox" checked={importCreateRos} onChange={e=>setImportCreateRos(e.target.checked)} style={{width:15,height:15,accentColor:"var(--brand)",flexShrink:0}}/>
            <div>
              <div style={{fontWeight:600}}>Auto-create Release Orders (ROs)</div>
              <div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>One RO per MPO with spots spread evenly across the month</div>
            </div>
            <span style={{marginLeft:"auto",fontSize:11,color:"var(--brand)",fontWeight:600,flexShrink:0}}>{importCreateRos?`+${importPreview.dbRows.length} ROs`:""}</span>
          </label>
          <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
            <button className="btn btn-ghost" onClick={()=>setImportPreview(null)}>Cancel</button>
            <button className="btn btn-primary" onClick={handleConfirmImport} disabled={importing}>
              {importing?"Importing…":`Confirm — Import ${importPreview.dbRows.length} MPOs`}
            </button>
          </div>
        </Modal>
      )}

      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:8}}>
        {tab==="media-buy"?(
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            <span style={{fontSize:12,color:"var(--text3)"}}>Month:</span>
            <input type="month" className="form-input" style={{width:"auto",fontSize:12,padding:"5px 8px"}} value={mbMonth} onChange={e=>setMbMonth(e.target.value)}/>
            <select className="form-input" style={{width:"auto",fontSize:12,padding:"5px 8px"}} value={mbAgency} onChange={e=>setMbAgency(e.target.value)}>
              <option value="">All Agencies</option>
              {[...new Set((mpos||[]).map(m=>m.agency).filter(Boolean))].sort().map(a=><option key={a} value={a}>{a}</option>)}
            </select>
            <span style={{fontSize:12,color:"var(--text3)"}}>From:</span>
            <input type="date" className="form-input" style={{width:"auto",fontSize:12,padding:"5px 8px"}} value={from} onChange={e=>setFrom(e.target.value)}/>
            <span style={{fontSize:12,color:"var(--text3)"}}>To:</span>
            <input type="date" className="form-input" style={{width:"auto",fontSize:12,padding:"5px 8px"}} value={to} onChange={e=>setTo(e.target.value)}/>
            {hasMediaBuyFilters&&<button className="btn btn-sm btn-ghost" onClick={clearMediaBuyFilters}>Clear filters</button>}
          </div>
        ):(
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            <span style={{fontSize:12,color:"var(--text3)"}}>Period:</span>
            <input type="date" className="form-input" style={{width:"auto",fontSize:12,padding:"5px 8px"}} value={from} onChange={e=>setFrom(e.target.value)}/>
            <span style={{fontSize:12,color:"var(--text3)"}}>to</span>
            <input type="date" className="form-input" style={{width:"auto",fontSize:12,padding:"5px 8px"}} value={to} onChange={e=>setTo(e.target.value)}/>
            {(from||to)&&<button className="btn btn-sm btn-ghost" onClick={()=>{setFrom("");setTo("");}}>Clear</button>}
          </div>
        )}
        <div style={{display:"flex",gap:8,alignItems:"center"}}>
          <input ref={importInputRef} type="file" accept=".xlsx,.xls" style={{display:"none"}} onChange={handleImportRegister}/>
          <button className="btn btn-ghost" onClick={()=>importInputRef.current?.click()} disabled={importing} title="Import Starlife Register (.xlsx)">
            {importing?"Importing…":"Import Register"}
          </button>
          <button className="btn btn-primary" onClick={exportExcel}>{tab==="media-buy"?"Export Excel":"Export CSV"}</button>
        </div>
      </div>
      <div className="tabs">{TABS.map(t=><button key={t} className={`tab ${tab===t?"active":""}`} onClick={()=>setTab(t)}>{TAB_LABELS[t]}</button>)}</div>

      {tab==="summary"&&(()=>{
        // ── All-data totals (not filtered by date range) ───────────────────────
        const allMpos=mpos||[];
        const allRos=ros||[];
        const allRec=(receivables||[]).map((r:any)=>({...r,status:computeStatus(r)}));
        const allPay=(payables||[]).map((p:any)=>({...p,status:computeStatus(p)}));

        const totalMpoValue=allMpos.reduce((a:number,m:any)=>a+getMpoReportValue(m),0);
        const activeMpos=allMpos.filter((m:any)=>m.status==="active").length;
        const totalRoValue=allRos.reduce((a:number,ro:any)=>a+convertAmt(calcRoTotals(ro,whtRate).amountPayable,ro.currency||"NGN",dCcy),0);
        const totalRos=allRos.length;
        const totalSpots=allRos.reduce((a:number,ro:any)=>a+sumRoScheduleSpots(ro),0);

        const totalBilled=allRec.reduce((a:number,r:any)=>a+convertAmt(r.amount,r.currency||"NGN",dCcy),0);
        const totalCollected=allRec.reduce((a:number,r:any)=>a+convertAmt(r.paid,r.currency||"NGN",dCcy),0);
        const cPct=totalBilled>0?Math.round(totalCollected/totalBilled*100):0;
        const overdueRec=allRec.filter((r:any)=>r.status==="overdue");
        const overdueAmt=overdueRec.reduce((a:number,r:any)=>a+convertAmt(r.amount-r.paid,r.currency||"NGN",dCcy),0);

        const totalPayable=allPay.reduce((a:number,p:any)=>a+convertAmt(p.amount,p.currency||"NGN",dCcy),0);
        const totalPaid=allPay.reduce((a:number,p:any)=>a+convertAmt(p.paid,p.currency||"NGN",dCcy),0);
        const netPos=totalCollected-totalPaid;

        // Shadow outer-scope chart data with all-data versions
        const sDist=[{label:"Active",value:allMpos.filter((m:any)=>m.status==="active").length,color:"#3B6D11"},{label:"Pending",value:allMpos.filter((m:any)=>m.status==="pending").length,color:"#854F0B"},{label:"Completed",value:allMpos.filter((m:any)=>m.status==="completed").length,color:"#185FA5"}].filter(d=>d.value>0);
        const rDonut=[{label:"Collected",value:totalCollected,color:"#3B6D11"},{label:"Outstanding",value:Math.max(0,totalBilled-totalCollected),color:"#A32D2D"}].filter(d=>d.value>0);

        // Top clients by MPO value (all mpos)
        const topClients=Object.values(allMpos.reduce((acc:any,m:any)=>{const k=m.client||"Unassigned";acc[k]=acc[k]||{name:k,amount:0};acc[k].amount+=getMpoReportValue(m);return acc;},{})).sort((a:any,b:any)=>b.amount-a.amount).slice(0,5) as any[];

        // Spend by agency (all mpos)
        const agencySpend=Object.values(allMpos.reduce((acc:any,m:any)=>{
          const k=m.agency||"(No Agency)";
          acc[k]=acc[k]||{name:k,amount:0,spots:0};
          acc[k].amount+=getMpoReportValue(m);
          acc[k].spots+=Number(m.spots||0);
          return acc;
        },{})).sort((a:any,b:any)=>b.amount-a.amount) as any[];

        // Top vendors by payable (all payables)
        const topVendors=Object.values(allPay.reduce((acc:any,p:any)=>{
          const k=p.vendor;acc[k]=acc[k]||{name:k,amount:0,paid:0};
          acc[k].amount+=convertAmt(p.amount,p.currency||"NGN",dCcy);
          acc[k].paid+=convertAmt(p.paid,p.currency||"NGN",dCcy);
          return acc;
        },{})).sort((a:any,b:any)=>b.amount-a.amount).slice(0,5) as any[];

        // Invoice status breakdown (all receivables)
        const recByStatus={paid:allRec.filter((r:any)=>r.status==="paid").length,partial:allRec.filter((r:any)=>r.status==="partial").length,overdue:allRec.filter((r:any)=>r.status==="overdue").length,pending:allRec.filter((r:any)=>r.status==="pending").length};

        const KPIs=[
          {label:"Total MPO Value",  val:fmtK(totalMpoValue,sym),  sub:`${allMpos.length} orders`,          color:"#534AB7"},
          {label:"Active Campaigns", val:activeMpos,               sub:`of ${allMpos.length} total`,         color:"#3B6D11"},
          {label:"Total RO Value",   val:fmtK(totalRoValue,sym),   sub:`${totalRos} ROs · ${totalSpots} spots`, color:"#185FA5"},
          {label:"Total Billed",     val:fmtK(totalBilled,sym),    sub:`${cPct}% collected`,                color:"#185FA5"},
          {label:"Outstanding",      val:fmtK(Math.max(0,totalBilled-totalCollected),sym), sub:`${overdueRec.length} overdue`, color:overdueRec.length>0?"#A32D2D":"#854F0B"},
          {label:"Total Payable",    val:fmtK(totalPayable,sym),   sub:`${fmtK(totalPaid,sym)} settled`,    color:"#854F0B"},
          {label:"Net Cash Position",val:fmtK(netPos,sym),         sub:netPos>=0?"Surplus":"Deficit",       color:netPos>=0?"#3B6D11":"#A32D2D"},
          {label:"Overdue Amount",   val:fmtK(overdueAmt,sym),     sub:`${overdueRec.length} invoices`,     color:overdueAmt>0?"#A32D2D":"#3B6D11"},
        ];

        return(
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            {/* KPI grid */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(160px,1fr))",gap:10}}>
              {KPIs.map(k=>(
                <div key={k.label} className="card" style={{padding:"14px 16px",borderLeft:`4px solid ${k.color}`}}>
                  <div style={{fontSize:10,fontWeight:600,letterSpacing:".06em",textTransform:"uppercase",color:"var(--text3)",marginBottom:4}}>{k.label}</div>
                  <div style={{fontSize:20,fontWeight:800,color:"var(--text)",lineHeight:1.1}}>{k.val}</div>
                  <div style={{fontSize:10,color:"var(--text3)",marginTop:4}}>{k.sub}</div>
                </div>
              ))}
            </div>

            {/* Charts row */}
            <div className="grid2">
              <div className="card" style={{paddingBottom:16}}>
                <div className="card-header"><span className="card-title">MPO Status Distribution</span></div>
                {sDist.length>0?<DonutChart data={sDist} size={148}/>:<p style={{color:"var(--text3)",textAlign:"center",padding:20}}>No data</p>}
              </div>
              <div className="card" style={{paddingBottom:16}}>
                <div className="card-header"><span className="card-title">Receivables Collection</span></div>
                {rDonut.length>0?<DonutChart data={rDonut} size={148}/>:<p style={{color:"var(--text3)",textAlign:"center",padding:20}}>No data</p>}
                <div style={{marginTop:10,padding:"0 4px"}}>
                  <div style={{display:"flex",justifyContent:"space-between",fontSize:12,color:"var(--text2)",marginBottom:4}}><span>Collection rate</span><strong>{cPct}%</strong></div>
                  <div className="progress-bar"><div className="progress-fill" style={{width:`${cPct}%`}}/></div>
                </div>
              </div>
            </div>

            {/* Invoice status breakdown */}
            <div className="card">
              <div className="card-header"><span className="card-title">Invoice Status Breakdown</span></div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:0}}>
                {([["Paid",recByStatus.paid,"#3B6D11","#EAF3DE"],["Partial",recByStatus.partial,"#854F0B","#FAEEDA"],["Overdue",recByStatus.overdue,"#A32D2D","#FCEBEB"],["Pending",recByStatus.pending,"#185FA5","#E6F1FB"]] as [string,number,string,string][]).map(([label,count,color,bg])=>(
                  <div key={label} style={{padding:"14px 16px",background:bg,display:"flex",flexDirection:"column",gap:4,borderRight:"1px solid var(--border-c)"}}>
                    <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color}}>{label}</div>
                    <div style={{fontSize:26,fontWeight:800,color}}>{count}</div>
                    <div style={{fontSize:10,color:"var(--text3)"}}>invoice{count!==1?"s":""}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Top clients + top vendors */}
            <div className="grid2">
              <div className="card">
                <div className="card-header"><span className="card-title">Top Clients by MPO Value</span></div>
                {topClients.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:16,fontSize:12}}>No data</p>:(
                  <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                    <thead><tr>{["Client","MPO Value","Share"].map(h=><th key={h} style={{padding:"6px 8px",textAlign:"left",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"1px solid var(--border-c)"}}>{h}</th>)}</tr></thead>
                    <tbody>{topClients.map((c:any,i)=>{
                      const share=totalMpoValue>0?Math.round(c.amount/totalMpoValue*100):0;
                      return(
                        <tr key={c.name}>
                          <td style={{padding:"7px 8px",fontWeight:500,borderBottom:"1px solid var(--border-c)"}}><div style={{display:"flex",alignItems:"center",gap:6}}><div style={{width:6,height:6,borderRadius:"50%",background:["#534AB7","#185FA5","#3B6D11","#854F0B","#D85A30"][i],flexShrink:0}}/>{c.name}</div></td>
                          <td style={{padding:"7px 8px",fontWeight:700,borderBottom:"1px solid var(--border-c)"}}>{fmtK(c.amount,sym)}</td>
                          <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)"}}>
                            <div style={{display:"flex",alignItems:"center",gap:6}}>
                              <div style={{flex:1,height:5,background:"var(--bg3)",borderRadius:3}}><div style={{width:`${share}%`,height:"100%",background:["#534AB7","#185FA5","#3B6D11","#854F0B","#D85A30"][i],borderRadius:3}}/></div>
                              <span style={{fontSize:10,color:"var(--text3)",minWidth:28}}>{share}%</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                )}
              </div>
              <div className="card">
                <div className="card-header"><span className="card-title">Top Vendors by Payable</span></div>
                {topVendors.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:16,fontSize:12}}>No data</p>:(
                  <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                    <thead><tr>{["Vendor","Total","Settled"].map(h=><th key={h} style={{padding:"6px 8px",textAlign:"left",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"1px solid var(--border-c)"}}>{h}</th>)}</tr></thead>
                    <tbody>{topVendors.map((v:any,i)=>{
                      const pct=v.amount>0?Math.round(v.paid/v.amount*100):0;
                      return(
                        <tr key={v.name}>
                          <td style={{padding:"7px 8px",fontWeight:500,borderBottom:"1px solid var(--border-c)"}}><div style={{display:"flex",alignItems:"center",gap:6}}><div style={{width:6,height:6,borderRadius:"50%",background:["#854F0B","#534AB7","#185FA5","#3B6D11","#D85A30"][i],flexShrink:0}}/>{v.name}</div></td>
                          <td style={{padding:"7px 8px",fontWeight:700,borderBottom:"1px solid var(--border-c)"}}>{fmtK(v.amount,sym)}</td>
                          <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)"}}>
                            <div style={{display:"flex",alignItems:"center",gap:6}}>
                              <div style={{flex:1,height:5,background:"var(--bg3)",borderRadius:3}}><div style={{width:`${pct}%`,height:"100%",background:"#3B6D11",borderRadius:3}}/></div>
                              <span style={{fontSize:10,color:"var(--text3)",minWidth:28}}>{pct}%</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Spend by Agency */}
            {(()=>{
              const PAGE=10;
              const visibleAgency=agencySpendExpanded?agencySpend:agencySpend.slice(0,PAGE);
              return(
                <div className="card">
                  <div className="card-header">
                    <span className="card-title">Spend by Agency</span>
                    {agencySpend.length>0&&<span style={{fontSize:11,color:"var(--text3)"}}>Showing {visibleAgency.length} of {agencySpend.length}</span>}
                  </div>
                  {agencySpend.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:16,fontSize:12}}>No data</p>:(
                    <>
                      <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                        <thead><tr>{["Agency","MPO Value","Spots","Share"].map(h=><th key={h} style={{padding:"6px 8px",textAlign:"left",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"1px solid var(--border-c)"}}>{h}</th>)}</tr></thead>
                        <tbody>{visibleAgency.map((a:any,i:number)=>{
                          const share=totalMpoValue>0?Math.round(a.amount/totalMpoValue*100):0;
                          const colors=["#534AB7","#185FA5","#3B6D11","#854F0B","#D85A30"];
                          const col=colors[i%colors.length];
                          return(
                            <tr key={a.name}>
                              <td style={{padding:"7px 8px",fontWeight:500,borderBottom:"1px solid var(--border-c)"}}><div style={{display:"flex",alignItems:"center",gap:6}}><div style={{width:6,height:6,borderRadius:"50%",background:col,flexShrink:0}}/>{a.name}</div></td>
                              <td style={{padding:"7px 8px",fontWeight:700,borderBottom:"1px solid var(--border-c)"}}>{fmtK(a.amount,sym)}</td>
                              <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)",color:"var(--text2)"}}>{a.spots||"—"}</td>
                              <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)"}}>
                                <div style={{display:"flex",alignItems:"center",gap:6}}>
                                  <div style={{flex:1,height:5,background:"var(--bg3)",borderRadius:3}}><div style={{width:`${share}%`,height:"100%",background:col,borderRadius:3}}/></div>
                                  <span style={{fontSize:10,color:"var(--text3)",minWidth:28}}>{share}%</span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}</tbody>
                      </table>
                      {agencySpend.length>PAGE&&(
                        <button onClick={()=>setAgencySpendExpanded(v=>!v)} style={{width:"100%",padding:"9px 0",background:"none",border:"none",borderTop:"1px solid var(--border-c)",cursor:"pointer",fontSize:12,color:"var(--brand)",fontWeight:600,display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
                          <span>{agencySpendExpanded?`▲ Show top ${PAGE}`:`▼ Show all ${agencySpend.length} agencies`}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })()}

            {/* Overdue invoices list */}
            {overdueRec.length>0&&(
              <div className="card">
                <div className="card-header"><span className="card-title" style={{color:"#A32D2D"}}>Overdue Invoices</span><span className="badge badge-red">{overdueRec.length}</span></div>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                  <thead><tr>{["Invoice","Client","MPO","Due Date","Amount","Balance"].map(h=><th key={h} style={{padding:"6px 8px",textAlign:"left",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"1px solid var(--border-c)"}}>{h}</th>)}</tr></thead>
                  <tbody>{overdueRec.map(r=>{
                    const bal=convertAmt(r.amount-r.paid,r.currency||"NGN",dCcy);
                    return(
                      <tr key={r.id}>
                        <td style={{padding:"7px 8px",fontFamily:"monospace",fontSize:11,borderBottom:"1px solid var(--border-c)"}}>{r.id}</td>
                        <td style={{padding:"7px 8px",fontWeight:500,borderBottom:"1px solid var(--border-c)"}}>{r.client}</td>
                        <td style={{padding:"7px 8px",fontSize:11,color:"var(--text3)",borderBottom:"1px solid var(--border-c)"}}>{r.mpo||"—"}</td>
                        <td style={{padding:"7px 8px",color:"#A32D2D",fontWeight:600,borderBottom:"1px solid var(--border-c)"}}>{r.due}</td>
                        <td style={{padding:"7px 8px",borderBottom:"1px solid var(--border-c)"}}>{fmtK(convertAmt(r.amount,r.currency||"NGN",dCcy),sym)}</td>
                        <td style={{padding:"7px 8px",fontWeight:700,color:"#A32D2D",borderBottom:"1px solid var(--border-c)"}}>{fmtK(bal,sym)}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}
      {tab==="by-client"&&(()=>{
        const totalClientMpo=clientReportRows.reduce((a:any,c:any)=>a+c.mpoValue,0);
        const totalClientRo=clientReportRows.reduce((a:any,c:any)=>a+c.roValue,0);
        const totalClientOutstanding=clientReportRows.reduce((a:any,c:any)=>a+c.outstanding,0);
        const topClient=clientReportRows[0];
        const collectionPct=clientReportRows.reduce((a:any,c:any)=>a+c.billed,0)>0?Math.round(clientReportRows.reduce((a:any,c:any)=>a+c.paid,0)/clientReportRows.reduce((a:any,c:any)=>a+c.billed,0)*100):0;
        const clientCards=[
          {label:"Reported Clients",value:clientReportRows.length,sub:`${clientReportRows.reduce((a:any,c:any)=>a+c.roCount,0)} ROs`,color:"#534AB7"},
          {label:"MPO Value",value:reportMoney(totalClientMpo),sub:`${clientReportRows.reduce((a:any,c:any)=>a+c.mpoCount,0)} MPOs`,color:"#185FA5"},
          {label:"RO Value",value:reportMoney(totalClientRo),sub:`${clientReportRows.reduce((a:any,c:any)=>a+c.roSpots,0)} RO spots`,color:"#3B6D11"},
          {label:"Top Client",value:topClient?.name||"-",sub:topClient?`${totalClientMpo>0?Math.round(topClient.mpoValue/totalClientMpo*100):0}% of MPO value`:"No client",color:"#854F0B"},
          {label:"Collection Rate",value:`${collectionPct}%`,sub:`${reportMoney(totalClientOutstanding)} outstanding`,color:totalClientOutstanding>0?"#A32D2D":"#3B6D11"},
        ];
        const topClients=clientReportRows.slice(0,5);
        const collectionWatch=clientReportRows.filter((c:any)=>c.outstanding>0).sort((a:any,b:any)=>b.outstanding-a.outstanding).slice(0,5);
        return(
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            <div style={{position:"sticky",top:0,zIndex:10,background:"var(--bg1)",paddingTop:8,paddingBottom:8,marginBottom:-4}}>
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(165px,1fr))",gap:10}}>
                {clientCards.map((k:any)=><div key={k.label} className="card" style={{padding:"14px 16px",borderLeft:`4px solid ${k.color}`}}><div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:5}}>{k.label}</div><div style={{fontSize:19,fontWeight:800,lineHeight:1.15,color:"var(--text)",overflowWrap:"anywhere"}}>{k.value}</div><div style={{fontSize:10,color:"var(--text3)",marginTop:5}}>{k.sub}</div></div>)}
              </div>
            </div>
            <div className="card">
              <div className="card-header"><span className="card-title">Client Value by Spend</span><span className="badge">{clientReportRows.length}</span></div>
              {clientReportRows.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:20}}>No client data</p>:<BarChart data={clientReportRows.slice(0,15).map((c:any)=>({label:c.name,value:c.mpoValue||c.roValue}))} height={245} colors={reportColors}/>}
            </div>
            <div className="grid2">
              <div className="card">
                <div className="card-header"><span className="card-title">Top Client Concentration</span></div>
                {topClients.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:16,fontSize:12}}>No data</p>:topClients.map((c:any,i:number)=>{
                  const share=totalClientMpo>0?Math.round(c.mpoValue/totalClientMpo*100):0;
                  const col=reportColors[i%reportColors.length];
                  return <div key={c.name} style={{padding:"9px 0",borderBottom:"1px solid var(--border-c)"}}><div style={{display:"flex",justifyContent:"space-between",gap:8,fontSize:12,marginBottom:5}}><span style={{fontWeight:700}}>{c.name}</span><span style={{color:"var(--text2)"}}>{reportMoney(c.mpoValue)}</span></div><div style={{display:"flex",alignItems:"center",gap:8}}><div style={{flex:1,height:6,background:"var(--bg3)",borderRadius:4,overflow:"hidden"}}><div style={{width:`${share}%`,height:"100%",background:col}}/></div><span style={{fontSize:10,color:"var(--text3)",minWidth:32,textAlign:"right"}}>{share}%</span></div></div>;
                })}
              </div>
              <div className="card">
                <div className="card-header"><span className="card-title">Collection Watch</span></div>
                {collectionWatch.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:16,fontSize:12}}>No outstanding balances</p>:collectionWatch.map((c:any)=><div key={c.name} style={{display:"flex",justifyContent:"space-between",gap:12,padding:"9px 0",borderBottom:"1px solid var(--border-c)",fontSize:12}}><span style={{fontWeight:700}}>{c.name}</span><span style={{fontWeight:800,color:"#A32D2D"}}>{reportMoney(c.outstanding)}</span></div>)}
              </div>
            </div>
            {(()=>{
              const PAGE=10;
              const visibleClients=clientTableExpanded?clientReportRows:clientReportRows.slice(0,PAGE);
              return(
                <div className="card" style={{padding:0,overflow:"auto"}}>
                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"10px 14px 8px",borderBottom:"1px solid var(--border-c)"}}>
                    <span style={{fontWeight:700,fontSize:13}}>Client Breakdown</span>
                    <span style={{fontSize:11,color:"var(--text3)"}}>Showing {visibleClients.length} of {clientReportRows.length}</span>
                  </div>
                  <table style={{width:"100%",borderCollapse:"collapse",fontSize:12,minWidth:1040}}>
                    <thead><tr>{["Client","MPO Value","RO Value","MPOs","ROs","MPO Spots","RO Spots","Campaigns","Vendors","Agencies","Billed","Paid","Outstanding"].map(h=><th key={h} style={{padding:"9px 10px",textAlign:"left",fontSize:10,fontWeight:800,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"2px solid var(--border-c)",background:"var(--bg3)",position:"sticky",top:0}}>{h}</th>)}</tr></thead>
                    <tbody>{clientReportRows.length===0?<tr><td colSpan={13} style={{padding:24,textAlign:"center",color:"var(--text3)"}}>No client data</td></tr>:visibleClients.map((c:any,i:number)=><tr key={c.name} style={{background:i%2===0?"var(--bg1)":"var(--bg2)",borderBottom:"1px solid var(--border-c)"}}><td style={{padding:"8px 10px",fontWeight:800}}>{c.name}</td><td style={{padding:"8px 10px",fontWeight:700,color:"#185FA5"}}>{reportMoney(c.mpoValue)}</td><td style={{padding:"8px 10px",fontWeight:700,color:"#3B6D11"}}>{reportMoney(c.roValue)}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{c.mpoCount}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{c.roCount}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{c.mpoSpots}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{c.roSpots}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{c.campaigns}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{c.vendors}</td><td style={{padding:"8px 10px",color:"var(--text2)"}}>{c.agencies||"-"}</td><td style={{padding:"8px 10px"}}>{reportMoney(c.billed)}</td><td style={{padding:"8px 10px",color:"#3B6D11",fontWeight:700}}>{reportMoney(c.paid)}</td><td style={{padding:"8px 10px",color:c.outstanding>0?"#A32D2D":"var(--text2)",fontWeight:800}}>{reportMoney(c.outstanding)}</td></tr>)}</tbody>
                  </table>
                  {clientReportRows.length>PAGE&&(
                    <button onClick={()=>setClientTableExpanded(v=>!v)} style={{width:"100%",padding:"9px 0",background:"none",border:"none",borderTop:"1px solid var(--border-c)",cursor:"pointer",fontSize:12,color:"var(--brand)",fontWeight:600,display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
                      {clientTableExpanded?`▲ Show top ${PAGE} clients`:`▼ Show all ${clientReportRows.length} clients`}
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })()}
      {tab==="by-agency"&&(()=>{
        const totalAgencyMpo=agencyReportRows.reduce((a:any,r:any)=>a+r.mpoValue,0);
        const totalAgencyRo=agencyReportRows.reduce((a:any,r:any)=>a+r.roValue,0);
        const topAgency=agencyReportRows[0];
        const agencyCards=[
          {label:"Agencies",value:agencyReportRows.length,sub:`${agencyReportRows.reduce((a:any,r:any)=>a+r.clients,0)} client links`,color:"#534AB7"},
          {label:"MPO Value",value:reportMoney(totalAgencyMpo),sub:`${agencyReportRows.reduce((a:any,r:any)=>a+r.mpoCount,0)} MPOs`,color:"#185FA5"},
          {label:"RO Value",value:reportMoney(totalAgencyRo),sub:`${agencyReportRows.reduce((a:any,r:any)=>a+r.roCount,0)} ROs`,color:"#3B6D11"},
          {label:"Top Agency",value:topAgency?.name||"-",sub:topAgency?`${totalAgencyMpo>0?Math.round(topAgency.mpoValue/totalAgencyMpo*100):0}% of MPO value`:"No agency",color:"#854F0B"},
          {label:"Booked Spots",value:agencyReportRows.reduce((a:any,r:any)=>a+r.spots,0),sub:"MPO and RO schedules",color:"#D85A30"},
        ];
        return(
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            <div style={{position:"sticky",top:0,zIndex:10,background:"var(--bg1)",paddingTop:8,paddingBottom:8,marginBottom:-4}}>
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(165px,1fr))",gap:10}}>
                {agencyCards.map((k:any)=><div key={k.label} className="card" style={{padding:"14px 16px",borderLeft:`4px solid ${k.color}`}}><div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".06em",color:"var(--text3)",marginBottom:5}}>{k.label}</div><div style={{fontSize:19,fontWeight:800,lineHeight:1.15,color:"var(--text)",overflowWrap:"anywhere"}}>{k.value}</div><div style={{fontSize:10,color:"var(--text3)",marginTop:5}}>{k.sub}</div></div>)}
              </div>
            </div>
            <div className="card">
              <div className="card-header"><span className="card-title">Agency Value by Spend</span><span className="badge">{agencyReportRows.length}</span></div>
              {agencyReportRows.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:20}}>No agency data</p>:<BarChart data={agencyReportRows.slice(0,15).map((a:any)=>({label:a.name,value:a.mpoValue||a.roValue}))} height={245} colors={reportColors}/>}
            </div>
            <div className="grid2">
              <div className="card">
                <div className="card-header"><span className="card-title">Agency Share</span></div>
                {agencyReportRows.slice(0,6).map((a:any,i:number)=>{
                  const share=totalAgencyMpo>0?Math.round(a.mpoValue/totalAgencyMpo*100):0;
                  const col=reportColors[i%reportColors.length];
                  return <div key={a.name} style={{padding:"9px 0",borderBottom:"1px solid var(--border-c)"}}><div style={{display:"flex",justifyContent:"space-between",gap:8,fontSize:12,marginBottom:5}}><span style={{fontWeight:700}}>{a.name}</span><span style={{color:"var(--text2)"}}>{reportMoney(a.mpoValue)}</span></div><div style={{display:"flex",alignItems:"center",gap:8}}><div style={{flex:1,height:6,background:"var(--bg3)",borderRadius:4,overflow:"hidden"}}><div style={{width:`${share}%`,height:"100%",background:col}}/></div><span style={{fontSize:10,color:"var(--text3)",minWidth:32,textAlign:"right"}}>{share}%</span></div></div>;
                })}
                {agencyReportRows.length===0&&<p style={{color:"var(--text3)",textAlign:"center",padding:16,fontSize:12}}>No data</p>}
              </div>
              <div className="card">
                <div className="card-header"><span className="card-title">Activity Mix</span></div>
                {agencyReportRows.slice(0,6).map((a:any)=><div key={a.name} style={{display:"grid",gridTemplateColumns:"1fr auto auto",gap:10,padding:"9px 0",borderBottom:"1px solid var(--border-c)",fontSize:12,alignItems:"center"}}><span style={{fontWeight:700}}>{a.name}</span><span style={{color:"var(--text2)"}}>{a.clients} clients</span><span style={{fontWeight:800,color:"#3B6D11"}}>{a.spots} spots</span></div>)}
                {agencyReportRows.length===0&&<p style={{color:"var(--text3)",textAlign:"center",padding:16,fontSize:12}}>No activity</p>}
              </div>
            </div>
            {(()=>{
              const PAGE=10;
              const visibleAgencies=agencyTableExpanded?agencyReportRows:agencyReportRows.slice(0,PAGE);
              return(
                <div className="card" style={{padding:0,overflow:"auto"}}>
                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"10px 14px 8px",borderBottom:"1px solid var(--border-c)"}}>
                    <span style={{fontWeight:700,fontSize:13}}>Agency Breakdown</span>
                    <span style={{fontSize:11,color:"var(--text3)"}}>Showing {visibleAgencies.length} of {agencyReportRows.length}</span>
                  </div>
                  <table style={{width:"100%",borderCollapse:"collapse",fontSize:12,minWidth:880}}>
                    <thead><tr>{["Agency","MPO Value","RO Value","MPOs","ROs","Clients","Campaigns","Vendors","Spots","Share"].map(h=><th key={h} style={{padding:"9px 10px",textAlign:"left",fontSize:10,fontWeight:800,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"2px solid var(--border-c)",background:"var(--bg3)",position:"sticky",top:0}}>{h}</th>)}</tr></thead>
                    <tbody>{agencyReportRows.length===0?<tr><td colSpan={10} style={{padding:24,textAlign:"center",color:"var(--text3)"}}>No agency data</td></tr>:visibleAgencies.map((a:any,i:number)=>{const share=totalAgencyMpo>0?Math.round(a.mpoValue/totalAgencyMpo*100):0;return <tr key={a.name} style={{background:i%2===0?"var(--bg1)":"var(--bg2)",borderBottom:"1px solid var(--border-c)"}}><td style={{padding:"8px 10px",fontWeight:800}}>{a.name}</td><td style={{padding:"8px 10px",fontWeight:700,color:"#185FA5"}}>{reportMoney(a.mpoValue)}</td><td style={{padding:"8px 10px",fontWeight:700,color:"#3B6D11"}}>{reportMoney(a.roValue)}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{a.mpoCount}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{a.roCount}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{a.clients}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{a.campaigns}</td><td style={{padding:"8px 10px",textAlign:"center"}}>{a.vendors}</td><td style={{padding:"8px 10px",textAlign:"center",fontWeight:700}}>{a.spots}</td><td style={{padding:"8px 10px",fontWeight:800}}>{share}%</td></tr>;})}</tbody>
                  </table>
                  {agencyReportRows.length>PAGE&&(
                    <button onClick={()=>setAgencyTableExpanded(v=>!v)} style={{width:"100%",padding:"9px 0",background:"none",border:"none",borderTop:"1px solid var(--border-c)",cursor:"pointer",fontSize:12,color:"var(--brand)",fontWeight:600,display:"flex",alignItems:"center",justifyContent:"center",gap:6}}>
                      {agencyTableExpanded?`▲ Show top ${PAGE} agencies`:`▼ Show all ${agencyReportRows.length} agencies`}
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })()}
      {tab==="by-channel"&&(()=>{const channelRows=Object.values(fM.reduce((acc:any,m:any)=>{const ch=m.channel||"Other";if(!acc[ch])acc[ch]={label:ch,value:0};acc[ch].value+=getMpoReportValueInRange(m);return acc;},{})).sort((a:any,b:any)=>b.value-a.value);return <div className="card"><div className="card-header"><span className="card-title">Spend by Channel</span></div>{channelRows.length===0?<p style={{color:"var(--text3)",textAlign:"center",padding:20}}>No channel data</p>:<BarChart data={channelRows} height={180} colors={reportColors}/>}</div>;})()}
      {tab==="cash-flow"&&(<div className="grid2">
        <div className="card"><div className="card-header"><span className="card-title">Rec vs Pay</span></div><BarChart data={[{label:"Billed",values:[tB,0]},{label:"Collected",values:[tPd,0]},{label:"Payable",values:[0,lP.reduce((a,p)=>a+convertAmt(p.amount,p.currency||"NGN",dCcy),0)]},{label:"Settled",values:[0,lP.reduce((a,p)=>a+convertAmt(p.paid,p.currency||"NGN",dCcy),0)]}]} height={175} colors={["#534AB7","#D85A30"]}/></div>
        <div className="card"><div className="card-header"><span className="card-title">Net Position ({sym})</span></div>
          {[{l:"Total Billed",v:fmtK(tB,sym),c:"var(--text)"},{l:"Collected",v:fmtK(tPd,sym),c:"#3B6D11"},{l:"Total Payable",v:fmtK(lP.reduce((a,p)=>a+convertAmt(p.amount,p.currency||"NGN",dCcy),0),sym),c:"#8B4500"},{l:"Net Cash",v:fmtK(tPd-lP.reduce((a,p)=>a+convertAmt(p.paid,p.currency||"NGN",dCcy),0),sym),c:(tPd-lP.reduce((a,p)=>a+convertAmt(p.paid,p.currency||"NGN",dCcy),0))>=0?"#3B6D11":"#A32D2D"}].map(s=>(
            <div key={s.l} style={{display:"flex",justifyContent:"space-between",padding:"9px 0",borderBottom:"var(--border)"}}><span style={{fontSize:13,color:"var(--text2)"}}>{s.l}</span><span style={{fontSize:13,fontWeight:700,color:s.c}}>{s.v}</span></div>
          ))}
        </div>
      </div>)}

      {tab==="trend"&&(()=>{
        // ── Period selection ──────────────────────────────────────────────────
        const allYears=[...new Set([...(ros||[]).map((ro:any)=>(ro.campaignMonth||ro.start||"").slice(0,4)),...(mpos||[]).map((m:any)=>(m.start||"").slice(0,4))].filter(y=>y&&y>="2020"))].sort().reverse();
        const mlbl=(m:string)=>new Date(m+"-02").toLocaleDateString("en-NG",{month:"short",year:"2-digit"});
        const trendMonths=trendWindow
          ?Array.from({length:12},(_,i)=>`${trendWindow}-${String(i+1).padStart(2,"0")}`)
          :Array.from({length:12},(_,i)=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-(11-i));return d.toISOString().slice(0,7);});
        // Prior-year months for YOY comparison
        const prevYear=trendWindow?String(Number(trendWindow)-1):null;
        const prevMonths=trendWindow
          ?Array.from({length:12},(_,i)=>`${prevYear}-${String(i+1).padStart(2,"0")}`)
          :Array.from({length:12},(_,i)=>{const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-(23-i));return d.toISOString().slice(0,7);});

        const roVal=(ro:any)=>convertAmt(calcRoTotals(ro,whtRate).amountPayable,ro.currency||"NGN",dCcy);
        const roByMonth=trendMonths.map(m=>{
          const rr=(ros||[]).filter((ro:any)=>(ro.campaignMonth||ro.start?.slice(0,7))===m);
          return{month:m,label:mlbl(m),value:rr.reduce((a:number,ro:any)=>a+roVal(ro),0),count:rr.length};
        });
        const prevRoByMonth=prevMonths.map(m=>{
          const rr=(ros||[]).filter((ro:any)=>(ro.campaignMonth||ro.start?.slice(0,7))===m);
          return{month:m,label:mlbl(m),value:rr.reduce((a:number,ro:any)=>a+roVal(ro),0),count:rr.length};
        });
        const mpoByMonth=trendMonths.map(m=>{
          const mm=(mpos||[]).filter((mp:any)=>mp.start?.slice(0,7)===m);
          return{month:m,label:mlbl(m),value:mm.reduce((a:number,mp:any)=>a+getMpoReportValue(mp),0),count:mm.length};
        });
        const prevMpoByMonth=prevMonths.map(m=>{
          const mm=(mpos||[]).filter((mp:any)=>mp.start?.slice(0,7)===m);
          return{month:m,label:mlbl(m),value:mm.reduce((a:number,mp:any)=>a+getMpoReportValue(mp),0),count:mm.length};
        });
        const allRecStatus=(receivables||[]).map((r:any)=>({...r,status:computeStatus(r)}));
        // Yearly aggregates (ascending so chart reads left→right)
        const allDataYears=[...new Set([...(ros||[]).map((ro:any)=>(ro.campaignMonth||ro.start||"").slice(0,4)),...(mpos||[]).map((m:any)=>(m.start||"").slice(0,4))].filter(y=>y&&y>="2020"))].sort();
        const yearlyData=allDataYears.map(y=>{
          const yRos=(ros||[]).filter((ro:any)=>(ro.campaignMonth||ro.start||"").startsWith(y));
          const yMpos=(mpos||[]).filter((mp:any)=>(mp.start||"").startsWith(y));
          const yRec=allRecStatus.filter((r:any)=>r.due?.startsWith(y));
          return{year:y,label:y,roValue:yRos.reduce((a:number,ro:any)=>a+roVal(ro),0),roCount:yRos.length,mpoValue:yMpos.reduce((a:number,mp:any)=>a+getMpoReportValue(mp),0),colValue:yRec.reduce((a:number,r:any)=>a+convertAmt(r.paid||0,r.currency||"NGN",dCcy),0)};
        });
        const colByMonth=trendMonths.map(m=>{
          const rr=allRecStatus.filter((r:any)=>r.due?.slice(0,7)===m);
          return{month:m,label:mlbl(m),value:rr.reduce((a:number,r:any)=>a+convertAmt(r.paid||0,r.currency||"NGN",dCcy),0)};
        });
        const total=roByMonth.reduce((a,d)=>a+d.value,0);
        const prevTotal=prevRoByMonth.reduce((a,d)=>a+d.value,0);
        const yoyPct=prevTotal>0?((total-prevTotal)/prevTotal*100):null;
        const yoyPos=yoyPct!=null&&yoyPct>=0;
        const best=roByMonth.reduce((a,b)=>b.value>a.value?b:a,roByMonth[0]);
        const avg=total/12;
        const last=roByMonth[roByMonth.length-1];
        const prev=roByMonth[roByMonth.length-2];
        const mom=prev.value>0?((last.value-prev.value)/prev.value*100):0;
        const momPos=mom>=0;
        const periodLabel=trendWindow?`Full year ${trendWindow}`:"Rolling last 12 months";
        return(
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            {/* Sticky period filter + KPI header */}
            <div style={{position:"sticky",top:0,zIndex:10,background:"var(--bg1)",paddingTop:8,paddingBottom:8,marginBottom:-4,display:"flex",flexDirection:"column",gap:10}}>
              {/* Period filter */}
              <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                <span style={{fontSize:12,color:"var(--text3)",fontWeight:500}}>Period:</span>
                <select className="form-input" style={{width:"auto",fontSize:12,padding:"4px 10px"}} value={trendWindow} onChange={e=>setTrendWindow(e.target.value)}>
                  <option value="">Last 12 months (rolling)</option>
                  {allYears.map(y=><option key={y} value={y}>{y} (full year)</option>)}
                </select>
                {trendWindow&&<span style={{fontSize:11,color:"var(--text3)"}}>vs {prevYear} · YOY</span>}
                {trendWindow&&<button className="btn btn-sm btn-ghost" style={{fontSize:11}} onClick={()=>setTrendWindow("")}>✕ Reset</button>}
                <span style={{marginLeft:"auto",fontSize:11,color:"var(--text3)"}}>{periodLabel}</span>
              </div>
              {/* KPI row */}
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(155px,1fr))",gap:10}}>
                {([
                  {label:`${trendWindow||"12-Month"} Revenue`,val:fmtK(total,sym),sub:"net RO value after WHT",color:"#534AB7"},
                  {label:"Best Month",val:best.label,sub:fmtK(best.value,sym),color:"#3B6D11"},
                  {label:"Avg Monthly",val:fmtK(avg,sym),sub:"net RO per month",color:"#185FA5"},
                  {label:"MoM Growth",val:`${momPos?"+":""}${mom.toFixed(1)}%`,sub:`${prev.label} → ${last.label}`,color:momPos?"#3B6D11":"#A32D2D"},
                  {label:"YOY Growth",val:yoyPct!=null?`${yoyPos?"+":""}${yoyPct.toFixed(1)}%`:"—",sub:yoyPct!=null?`${trendWindow||"12 mo"} vs prior period`:"Insufficient prior data",color:yoyPct==null?"#999":yoyPos?"#3B6D11":"#A32D2D"},
                ] as {label:string;val:string;sub:string;color:string}[]).map(k=>(
                  <div key={k.label} className="card" style={{padding:"14px 16px",borderLeft:`4px solid ${k.color}`}}>
                    <div style={{fontSize:10,fontWeight:600,letterSpacing:".06em",textTransform:"uppercase",color:"var(--text3)",marginBottom:4,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{k.label}</div>
                    <div style={{fontSize:20,fontWeight:800,color:"var(--text)",lineHeight:1.2,wordBreak:"break-all"}}>{k.val}</div>
                    <div style={{fontSize:10,color:"var(--text3)",marginTop:4,lineHeight:1.4}}>{k.sub}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Revenue booked trend */}
            <div className="card" style={{paddingBottom:16}}>
              <div className="card-header">
                <span className="card-title">Revenue Booked</span>
                <span style={{fontSize:11,color:"var(--text3)"}}>Net RO value after WHT · {periodLabel}</span>
              </div>
              <div style={{paddingBottom:8}}>
                {total===0
                  ?<p style={{color:"var(--text3)",textAlign:"center",padding:20,fontSize:12}}>No RO data for this period</p>
                  :<AreaChart data={roByMonth} height={180} color="#534AB7"/>}
              </div>
              {yoyPct!=null&&(
                <div style={{display:"flex",gap:16,padding:"8px 16px 0",borderTop:"1px solid var(--border-c)",flexWrap:"wrap"}}>
                  <div style={{fontSize:12}}><span style={{color:"var(--text3)"}}>Current: </span><strong>{fmtK(total,sym)}</strong></div>
                  <div style={{fontSize:12}}><span style={{color:"var(--text3)"}}>Prior period: </span><strong>{fmtK(prevTotal,sym)}</strong></div>
                  <div style={{fontSize:12}}><span style={{color:"var(--text3)"}}>YOY: </span><strong style={{color:yoyPos?"#3B6D11":"#A32D2D"}}>{yoyPos?"+":""}{yoyPct.toFixed(1)}%</strong></div>
                </div>
              )}
            </div>

            {/* Collections + MPO pipeline */}
            <div className="grid2">
              <div className="card" style={{paddingBottom:16}}>
                <div className="card-header">
                  <span className="card-title">Collections Trend</span>
                  {(()=>{const prevColTotal=prevMonths.reduce((a:number,m:string)=>a+allRecStatus.filter((r:any)=>r.due?.slice(0,7)===m).reduce((s:number,r:any)=>s+convertAmt(r.paid||0,r.currency||"NGN",dCcy),0),0);const colTotal=colByMonth.reduce((a,d)=>a+d.value,0);const colYoy=prevColTotal>0?((colTotal-prevColTotal)/prevColTotal*100):null;return colYoy!=null?<span style={{fontSize:11,fontWeight:700,color:colYoy>=0?"#3B6D11":"#A32D2D",background:colYoy>=0?"#EAF3DE":"#FCEBEB",padding:"2px 8px",borderRadius:4}}>{colYoy>=0?"+":""}{colYoy.toFixed(1)}% YOY</span>:null;})()}
                </div>
                <div style={{paddingBottom:8}}>
                  {colByMonth.every(d=>d.value===0)
                    ?<p style={{color:"var(--text3)",textAlign:"center",padding:20,fontSize:12}}>No collections data</p>
                    :<AreaChart data={colByMonth} height={155} color="#3B6D11"/>}
                </div>
              </div>
              <div className="card" style={{paddingBottom:16}}>
                <div className="card-header">
                  <span className="card-title">MPO Pipeline Committed</span>
                  {(()=>{const prevMpoTotal=prevMpoByMonth.reduce((a,d)=>a+d.value,0);const mpoTotal=mpoByMonth.reduce((a,d)=>a+d.value,0);const mpoYoy=prevMpoTotal>0?((mpoTotal-prevMpoTotal)/prevMpoTotal*100):null;return mpoYoy!=null?<span style={{fontSize:11,fontWeight:700,color:mpoYoy>=0?"#3B6D11":"#A32D2D",background:mpoYoy>=0?"#EAF3DE":"#FCEBEB",padding:"2px 8px",borderRadius:4}}>{mpoYoy>=0?"+":""}{mpoYoy.toFixed(1)}% YOY</span>:null;})()}
                </div>
                <div style={{paddingBottom:8}}>
                  {mpoByMonth.every(d=>d.value===0)
                    ?<p style={{color:"var(--text3)",textAlign:"center",padding:20,fontSize:12}}>No MPO data</p>
                    :<AreaChart data={mpoByMonth} height={155} color="#185FA5"/>}
                </div>
              </div>
            </div>

            {/* Yearly trend overview */}
            {yearlyData.length>0&&(
              <div className="card">
                <div className="card-header">
                  <span className="card-title">Yearly Trend</span>
                  <span style={{fontSize:11,color:"var(--text3)"}}>Annual totals · click a row to drill into that year</span>
                </div>
                <div style={{paddingBottom:8}}>
                  <BarChart data={yearlyData.map(y=>({label:y.label,value:y.roValue}))} height={170} colors={["#534AB7"]}/>
                </div>
                <div style={{overflowX:"auto"}}>
                  <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                    <thead>
                      <tr>{["Year","ROs","Revenue Booked","MPO Committed","Collections","YOY Revenue"].map(h=>(
                        <th key={h} style={{padding:"6px 10px",textAlign:"left",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{h}</th>
                      ))}</tr>
                    </thead>
                    <tbody>{yearlyData.map((row,i)=>{
                      const prevY=yearlyData[i-1];
                      const yoyY=prevY&&prevY.roValue>0?((row.roValue-prevY.roValue)/prevY.roValue*100):null;
                      const yoyYPos=yoyY!=null&&yoyY>=0;
                      const isActive=row.year===trendWindow;
                      return(
                        <tr key={row.year} style={{background:isActive?"var(--brand-light)":i%2===0?"transparent":"var(--bg3)",cursor:"pointer",outline:isActive?"2px solid var(--brand)":"none",outlineOffset:-1}}
                          onClick={()=>setTrendWindow(isActive?"":row.year)}>
                          <td style={{padding:"7px 10px",fontWeight:700,borderBottom:"1px solid var(--border-c)"}}>{row.year}</td>
                          <td style={{padding:"7px 10px",color:"var(--text2)",borderBottom:"1px solid var(--border-c)"}}>{row.roCount||"—"}</td>
                          <td style={{padding:"7px 10px",fontWeight:700,borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{row.roValue>0?fmtK(row.roValue,sym):"—"}</td>
                          <td style={{padding:"7px 10px",color:"var(--text2)",borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{row.mpoValue>0?fmtK(row.mpoValue,sym):"—"}</td>
                          <td style={{padding:"7px 10px",color:"#3B6D11",borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{row.colValue>0?fmtK(row.colValue,sym):"—"}</td>
                          <td style={{padding:"7px 10px",borderBottom:"1px solid var(--border-c)"}}>{yoyY!=null?<span style={{fontSize:10,fontWeight:700,color:yoyYPos?"#3B6D11":"#A32D2D",background:yoyYPos?"#EAF3DE":"#FCEBEB",padding:"2px 6px",borderRadius:4,whiteSpace:"nowrap"}}>{yoyYPos?"+":""}{yoyY.toFixed(1)}%</span>:<span style={{color:"var(--text3)"}}>—</span>}</td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Month-by-month table */}
            <div className="card">
              <div className="card-header"><span className="card-title">Month-by-Month Breakdown</span><span style={{fontSize:11,color:"var(--text3)"}}>{periodLabel}</span></div>
              <div style={{overflowX:"auto"}}>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                  <thead>
                    <tr>{["Month","ROs","Revenue Booked","MPO Committed","Collections","MoM","YOY"].map(h=>(
                      <th key={h} style={{padding:"6px 10px",textAlign:"left",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".04em",color:"var(--text3)",borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{h}</th>
                    ))}</tr>
                  </thead>
                  <tbody>{roByMonth.map((row,i)=>{
                    const mpo=mpoByMonth[i];
                    const col=colByMonth[i];
                    const prevMom=i>0?roByMonth[i-1].value:null;
                    const momPct=prevMom!=null&&prevMom>0?((row.value-prevMom)/prevMom*100):null;
                    const momPos2=momPct!=null&&momPct>=0;
                    const prevYoyVal=prevRoByMonth[i]?.value??null;
                    const yoyRowPct=prevYoyVal!=null&&prevYoyVal>0?((row.value-prevYoyVal)/prevYoyVal*100):null;
                    const yoyRowPos=yoyRowPct!=null&&yoyRowPct>=0;
                    const badge=(pct:number|null,pos:boolean)=>pct!=null
                      ?<span style={{fontSize:10,fontWeight:700,color:pos?"#3B6D11":"#A32D2D",background:pos?"#EAF3DE":"#FCEBEB",padding:"2px 6px",borderRadius:4,whiteSpace:"nowrap"}}>{pos?"+":""}{pct.toFixed(1)}%</span>
                      :<span style={{color:"var(--text3)"}}>—</span>;
                    return(
                      <tr key={row.month} style={{background:i%2===0?"transparent":"var(--bg3)"}}>
                        <td style={{padding:"7px 10px",fontWeight:600,borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{row.label}</td>
                        <td style={{padding:"7px 10px",color:"var(--text2)",borderBottom:"1px solid var(--border-c)"}}>{row.count||"—"}</td>
                        <td style={{padding:"7px 10px",fontWeight:700,borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{row.value>0?fmtK(row.value,sym):"—"}</td>
                        <td style={{padding:"7px 10px",color:"var(--text2)",borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{mpo.value>0?fmtK(mpo.value,sym):"—"}</td>
                        <td style={{padding:"7px 10px",color:"#3B6D11",borderBottom:"1px solid var(--border-c)",whiteSpace:"nowrap"}}>{col.value>0?fmtK(col.value,sym):"—"}</td>
                        <td style={{padding:"7px 10px",borderBottom:"1px solid var(--border-c)"}}>{badge(momPct,momPos2)}</td>
                        <td style={{padding:"7px 10px",borderBottom:"1px solid var(--border-c)"}}>{badge(yoyRowPct,yoyRowPos)}</td>
                      </tr>
                    );
                  })}</tbody>
                  <tfoot>
                    <tr style={{background:"var(--bg3)",borderTop:"2px solid var(--border-c)"}}>
                      <td style={{padding:"8px 10px",fontWeight:700}} colSpan={2}>Totals</td>
                      <td style={{padding:"8px 10px",fontWeight:700,whiteSpace:"nowrap"}}>{fmtK(total,sym)}</td>
                      <td style={{padding:"8px 10px",fontWeight:700,whiteSpace:"nowrap"}}>{fmtK(mpoByMonth.reduce((a,d)=>a+d.value,0),sym)}</td>
                      <td style={{padding:"8px 10px",fontWeight:700,color:"#3B6D11",whiteSpace:"nowrap"}}>{fmtK(colByMonth.reduce((a,d)=>a+d.value,0),sym)}</td>
                      <td style={{padding:"8px 10px"}}></td>
                      <td style={{padding:"8px 10px"}}>{yoyPct!=null?<span style={{fontSize:11,fontWeight:700,color:yoyPos?"#3B6D11":"#A32D2D",background:yoyPos?"#EAF3DE":"#FCEBEB",padding:"2px 8px",borderRadius:4}}>{yoyPos?"+":""}{yoyPct.toFixed(1)}%</span>:"—"}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {tab==="media-buy"&&(
        <div>
          {/* Filters */}
          <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:12,alignItems:"center"}}>
            <select className="form-input" style={{width:"auto",fontSize:12}} value={mbClient} onChange={e=>setMbClient(e.target.value)}>
              <option value="">All Clients</option>
              {mbClients.map(c=><option key={c}>{c}</option>)}
            </select>
            <select className="form-input" style={{width:"auto",fontSize:12}} value={mbMpo} onChange={e=>setMbMpo(e.target.value)}>
              <option value="">All MPOs</option>
              {mbMpos.map(m=><option key={m}>{m}</option>)}
            </select>
            {hasMediaBuyFilters&&<button className="btn btn-sm btn-ghost" onClick={clearMediaBuyFilters}>Clear filters</button>}
            <span style={{marginLeft:"auto",fontSize:11,color:"var(--text3)"}}>{mbRows.length} RO{mbRows.length!==1?"s":""}</span>
          </div>

          <div className="card" style={{padding:0,overflow:"auto",maxHeight:"70vh"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:11,minWidth:900}}>
              <thead>
                <tr style={{background:"var(--bg3)"}}>
                  {["Agency Name","Client Name","Brand / Campaign","Month","Media Order No.","RO Number","Material / Duration","MPO Amt\n(incl VAT)","RO Amt\n(incl VAT)","RO Amt\nless VAT","Net Amt\nless WHT","No. of\nSpots","Rate Per\nSpot"].map(h=>(
                    <th key={h} style={{padding:"8px 10px",textAlign:"left",fontWeight:700,fontSize:10,letterSpacing:".04em",textTransform:"uppercase",color:"var(--text2)",borderBottom:"2px solid var(--border-c)",whiteSpace:"pre-line",lineHeight:1.2,position:"sticky",top:0,background:"var(--bg3)",zIndex:2}}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {mbRows.length===0?(
                  <tr><td colSpan={13} style={{padding:"32px 16px",textAlign:"center",color:"var(--text3)",fontSize:12}}>No ROs found. Create Release Orders in the Scheduling page.</td></tr>
                ):mbRows.map(({ro,mpo,totalSpots,roAmtLessVat,roAmtInclVat,mpoAmtInclVat,netAfterWht,monthLabel,agencyForRo},i)=>(
                  <tr key={ro.id} style={{background:i%2===0?"var(--bg1)":"var(--bg2)",borderBottom:"1px solid var(--border-c)"}}>
                    <td style={{padding:"7px 10px",fontWeight:500}}>{agencyForRo}</td>
                    <td style={{padding:"7px 10px"}}>{ro.client}</td>
                    <td style={{padding:"7px 10px"}}>{ro.campaign}</td>
                    <td style={{padding:"7px 10px",whiteSpace:"nowrap"}}>{monthLabel}</td>
                    <td style={{padding:"7px 10px",fontFamily:"monospace",fontSize:10}}>{ro.mpoId?reportIdLink(shortId(ro.mpoId),()=>openReportPreview("mpo",ro.mpoId)):"—"}</td>
                    <td style={{padding:"7px 10px",fontFamily:"monospace",fontSize:10}}>{reportIdLink(ro.id,()=>openReportPreview("ro",ro.id))}</td>
                    <td style={{padding:"7px 10px",fontSize:11}}>{[...new Set(getRoVisibleScheduleRows(ro).map((row:any)=>displayRoMaterialDuration(row.materialDuration)).filter(Boolean))].join(" / ")||displayRoMaterialDuration(ro.materialDuration||mpo?.materialDuration)}</td>
                    <td style={{padding:"7px 10px",fontWeight:600,background:"#fffde7",color:"#856404"}}>{sym}{mpoAmtInclVat.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                    <td style={{padding:"7px 10px",fontWeight:600}}>{sym}{roAmtInclVat.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                    <td style={{padding:"7px 10px"}}>{sym}{roAmtLessVat.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                    <td style={{padding:"7px 10px",fontWeight:600,color:"#3B6D11"}}>{sym}{netAfterWht.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                    <td style={{padding:"7px 10px",textAlign:"center",fontWeight:700}}>{totalSpots}</td>
                    <td style={{padding:"7px 10px",textAlign:"right",fontWeight:500}}>{totalSpots>0?sym+(netAfterWht/totalSpots).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS}):"—"}</td>
                  </tr>
                ))}
              </tbody>
              {mbRows.length>0&&(()=>{
                const totMpoVat=mbRows.reduce((a,r)=>a+r.mpoAmtInclVat,0);
                const totRoVat=mbRows.reduce((a,r)=>a+r.roAmtInclVat,0);
                const totRoLessVat=mbRows.reduce((a,r)=>a+r.roAmtLessVat,0);
                const totNet=mbRows.reduce((a,r)=>a+r.netAfterWht,0);
                const totSpots=mbRows.reduce((a,r)=>a+r.totalSpots,0);
                return(
                  <tfoot>
                    <tr style={{background:"var(--bg3)",fontWeight:700,borderTop:"2px solid var(--border-c)"}}>
                      <td colSpan={7} style={{padding:"8px 10px",fontSize:11,color:"var(--text2)"}}>TOTALS ({mbRows.length} ROs)</td>
                      <td style={{padding:"8px 10px",background:"#fffde7",color:"#856404"}}>{sym}{totMpoVat.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                      <td style={{padding:"8px 10px"}}>{sym}{totRoVat.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                      <td style={{padding:"8px 10px"}}>{sym}{totRoLessVat.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                      <td style={{padding:"8px 10px",color:"#3B6D11"}}>{sym}{totNet.toLocaleString("en",{maximumFractionDigits:APP_DECIMALS})}</td>
                      <td style={{padding:"8px 10px",textAlign:"center"}}>{totSpots}</td>
                      <td style={{padding:"8px 10px",textAlign:"right"}}>{totSpots>0?sym+(totNet/totSpots).toLocaleString("en",{maximumFractionDigits:APP_DECIMALS}):"—"}</td>
                    </tr>
                  </tfoot>
                );
              })()}
            </table>
          </div>
        </div>
      )}
    </div>
  );
});

/* ═══ REMINDERS ═══ */
const RemindersPage = React.memo(function RemindersPage({receivables,payables,mpos,user,toast,crmPanel,crmCount=0}){return <RoleGuard user={user} require="reminders"><RemContent receivables={receivables} payables={payables} mpos={mpos} toast={toast} crmPanel={crmPanel} crmCount={crmCount}/></RoleGuard>;});
function RemContent({receivables,payables,mpos,toast,crmPanel,crmCount=0}){
  const [sent,setSent]=useState({});
  const lR=receivables.map(r=>({...r,status:computeStatus(r)}));
  const lP=payables.map(p=>({...p,status:computeStatus(p)}));
  const reminders=[...lR.filter(r=>r.status==="overdue"||(daysUntil(r.due)<=7&&r.status!=="paid")).map(r=>({key:`rec-${r.id}`,icon:"💰",title:`Invoice ${r.id} — ${r.client}`,detail:`Balance ${fmt(r.amount-r.paid)} due ${r.due}`,urgency:r.status==="overdue"?"overdue":"upcoming",id:r.id})),...lP.filter(p=>p.status==="overdue"||(daysUntil(p.due)<=7&&p.status!=="paid")).map(p=>({key:`pay-${p.id}`,icon:"🧾",title:`Payable ${p.id} — ${p.vendor}`,detail:`Balance ${fmt(p.amount-p.paid)} due ${p.due}`,urgency:p.status==="overdue"?"overdue":"upcoming",id:p.id})),...mpos.filter(m=>m.exec==="delayed").map(m=>({key:`mpo-${m.id}`,icon:"📋",title:`MPO ${m.id} Delayed`,detail:m.campaign,urgency:"overdue",id:m.id}))];
  const sendR=r=>{setSent(s=>({...s,[r.key]:{ts:new Date().toLocaleTimeString()}}));toast(`Reminder sent for ${r.id}`,"info");};
  const sendAll=()=>{const u=reminders.filter(r=>!sent[r.key]);if(!u.length){toast("All sent","info");return;}const ns={...sent};u.forEach(r=>{ns[r.key]={ts:new Date().toLocaleTimeString()};});setSent(ns);toast(`${u.length} reminders sent`);};
  return(
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:8}}>
        <div><div style={{fontWeight:500,marginBottom:2}}>Reminder Centre</div><div style={{fontSize:12,color:"var(--text3)"}}>{reminders.filter(r=>!sent[r.key]).length} pending</div></div>
        <div style={{display:"flex",gap:8}}><button className="btn" onClick={()=>setSent({})}>Clear log</button><button className="btn btn-primary" onClick={sendAll}>Send all pending</button></div>
      </div>
      {crmPanel}
      {reminders.length===0&&crmCount===0&&<div className="card" style={{textAlign:"center",padding:48,color:"var(--text3)"}}><div style={{fontSize:32,marginBottom:12}}>🎉</div><div style={{fontWeight:500}}>No reminders needed</div></div>}
      {["overdue","upcoming"].map(urg=>{const items=reminders.filter(r=>r.urgency===urg);if(!items.length)return null;return(
        <div key={urg} className="card"><div className="card-header"><span className="card-title" style={{color:urg==="overdue"?"#A32D2D":"#854F0B"}}>{urg==="overdue"?"🔴 Overdue":"🟡 Due Soon"}</span></div>
          {items.map(r=><div key={r.key} style={{display:"flex",alignItems:"flex-start",gap:10,padding:"12px 0",borderBottom:"var(--border)",opacity:sent[r.key]?.5:1}}>
            <div style={{width:30,height:30,borderRadius:8,background:urg==="overdue"?"#FCEBEB":"#FFF4E5",display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,flexShrink:0}}>{r.icon}</div>
            <div style={{flex:1}}><div style={{fontSize:13,fontWeight:500}}>{r.title}</div><div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>{r.detail}</div>{sent[r.key]&&<div style={{fontSize:10,color:"#3B6D11",marginTop:3}}>✓ {sent[r.key].ts}</div>}</div>
            <button className="btn btn-sm" style={{background:urg==="overdue"?"#FCEBEB":"#FFF4E5",color:urg==="overdue"?"#A32D2D":"#8B4500",borderColor:urg==="overdue"?"#f5c6c6":"#F5C97A"}} onClick={()=>sendR(r)} disabled={!!sent[r.key]}>{sent[r.key]?"Sent ✓":"Send"}</button>
          </div>)}
        </div>
      );})}
    </div>
  );
}

/* ═══ AUDIT ═══ */
function AuditContent({auditLog}){
  const [filter,setFilter]=useState("all");
  const tags=["all","create","workflow","payment","reminder","delete","update"];
  const filtered=filter==="all"?auditLog:auditLog.filter(a=>a.tag===filter);
  return(
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
        <div><div style={{fontWeight:500,fontSize:15}}>Audit Log</div><div style={{fontSize:12,color:"var(--text3)"}}>{auditLog.length} events</div></div>
        <button className="btn btn-sm btn-ghost" onClick={()=>{const rows=[["Ts","User","Action","Entity","ID","Detail"],...auditLog.map(a=>[a.ts,a.userName,a.action,a.entity,a.entityId,a.detail])];const csv=rows.map(r=>r.map(c=>`"${c}"`).join(",")).join("\n");const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);a.download="audit.csv";a.click();}}>Export CSV</button>
      </div>
      <div className="tabs" style={{marginBottom:16}}>{tags.map(t=><button key={t} className={`tab ${filter===t?"active":""}`} onClick={()=>setFilter(t)}>{t}</button>)}</div>
      <div className="card">
        {filtered.length===0?<div style={{textAlign:"center",padding:32,color:"var(--text3)"}}>No events</div>
        :filtered.map(a=>(
          <div key={a.id} className="audit-item">
            <div className="audit-avatar" style={{background:a.userColor}}>{a.initials}</div>
            <div style={{flex:1}}><div style={{fontSize:13}}><strong>{a.userName}</strong> {a.action} <strong>{a.entity} {a.entityId}</strong><span style={{display:"inline-block",padding:"1px 6px",borderRadius:4,fontSize:10,fontWeight:600,marginLeft:6,background:TAG_COLORS[a.tag]||"#eee",color:TAG_TEXT[a.tag]||"#555"}}>{a.tag}</span></div><div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>{a.detail}</div></div>
            <div style={{fontSize:11,color:"var(--text3)",flexShrink:0,paddingTop:2}}>{a.ts}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ═══ USERS ═══ */
const ROLE_PERMISSIONS={
  admin:   ["dashboard","mpo","clients","crm","finance","budgets","revenue-target","reports","calendar","reminders","users","audit","invoice-wf","settings","dataviz","feed","production","portal"],
  manager: ["dashboard","mpo","clients","crm","finance","budgets","revenue-target","reports","calendar","reminders","audit","invoice-wf","feed"],
  viewer:  ["dashboard","mpo","clients","crm","revenue-target","calendar","feed"],
  client:  ["dashboard","revenue-target"],
};

function UsersContent({currentUser,toast}){
  const rc={admin:"badge-purple",manager:"badge-blue",viewer:"badge-gray",client:"badge-gray"};
  const [profiles,setProfiles]=useState([]);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(null);
  const [inviteEmail,setInviteEmail]=useState("");
  const [inviteRole,setInviteRole]=useState("viewer");
  const [inviting,setInviting]=useState(false);
  const isAdmin=currentUser?.role==="admin";

  const load=()=>{
    if(!currentUser?.workspace_id) return;
    setLoading(true);
    supabase.from("profiles")
      .select("id,name,role,initials,color,permissions,workspace_id")
      .eq("workspace_id",currentUser.workspace_id)
      .order("created_at",{ascending:true})
      .then(({data})=>{ if(data) setProfiles(data); setLoading(false); });
  };
  useEffect(load,[currentUser?.workspace_id]);

  const changeRole=async(uid,newRole)=>{
    setSaving(uid);
    const {error}=await supabase.from("profiles").update({
      role:newRole,
      permissions:ROLE_PERMISSIONS[newRole]||ROLE_PERMISSIONS.viewer,
    }).eq("id",uid);
    if(error) toast("Failed to update role","error");
    else{ setProfiles(p=>p.map(u=>u.id===uid?{...u,role:newRole,permissions:ROLE_PERMISSIONS[newRole]}:u)); toast("Role updated","success"); }
    setSaving(null);
  };

  const removeUser=async(uid,name)=>{
    if(!confirm(`Remove ${name} from the workspace?`)) return;
    const {error}=await supabase.from("profiles").update({workspace_id:null}).eq("id",uid);
    if(error) toast("Failed to remove user","error");
    else{ setProfiles(p=>p.filter(u=>u.id!==uid)); toast(`${name} removed`,"info"); }
  };

  const sendInvite=async(e)=>{
    e.preventDefault();
    if(!inviteEmail.trim()) return;
    setInviting(true);
    try{
      const {data,error}=await supabase.functions.invoke("invite-user",{
        body:{email:inviteEmail.trim(),role:inviteRole,workspaceId:currentUser?.workspace_id},
      });
      if(error||data?.error){
        toast(data?.error||error?.message||"Failed to send invite","error");
      } else {
        toast(`Invite email sent to ${inviteEmail}`,"success");
        setInviteEmail("");
      }
    }catch(err){
      toast("Failed to send invite — check Edge Function deployment","error");
    }
    setInviting(false);
  };

  const team=profiles;
  return(
    <div>
      <div className="stat-grid" style={{gridTemplateColumns:"repeat(3,1fr)"}}>
        {[
          {l:"Total Members", v:team.length},
          {l:"Admins",        v:team.filter(u=>u.role==="admin").length},
          {l:"Managers",      v:team.filter(u=>u.role==="manager").length},
        ].map(s=>(
          <div key={s.l} className="stat-card">
            <div className="stat-label">{s.l}</div>
            <div className="stat-value">{loading?"…":s.v}</div>
          </div>
        ))}
      </div>

      {/* Invite panel — admin only */}
      {isAdmin&&(
        <div className="card" style={{marginBottom:16}}>
          <div className="card-header"><span className="card-title">Invite Team Member</span></div>
          <form onSubmit={sendInvite} style={{display:"flex",gap:8,flexWrap:"wrap",padding:"12px 0 4px"}}>
            <input className="form-input" style={{flex:1,minWidth:180}} type="email" placeholder="colleague@agency.com" value={inviteEmail} onChange={e=>setInviteEmail(e.target.value)} required/>
            <select className="form-input" style={{width:120}} value={inviteRole} onChange={e=>setInviteRole(e.target.value)}>
              <option value="viewer">Viewer</option>
              <option value="manager">Manager</option>
              <option value="admin">Admin</option>
            </select>
            <button className="btn btn-primary btn-sm" type="submit" disabled={inviting}>{inviting?"Sending…":"Send invite"}</button>
          </form>
          <div style={{fontSize:11,color:"var(--text3)",paddingBottom:4}}>New signups are auto-assigned to this workspace as viewers. Promote them below.</div>
        </div>
      )}

      {/* Team list */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">Team Members</span>
          <button className="btn btn-sm btn-ghost" onClick={load} style={{fontSize:11}}>↻ Refresh</button>
        </div>
        {loading
          ? <div style={{padding:"20px 0",textAlign:"center",color:"var(--text3)",fontSize:12}}>Loading…</div>
          : team.length===0
            ? <div style={{padding:"20px 0",textAlign:"center",color:"var(--text3)",fontSize:12}}>No team members yet.</div>
            : team.map(u=>(
              <div key={u.id} style={{display:"flex",alignItems:"center",gap:12,padding:"12px 0",borderBottom:"var(--border)",flexWrap:"wrap"}}>
                <div style={{width:36,height:36,borderRadius:"50%",background:u.color||"#534AB7",display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontWeight:700,fontSize:12,flexShrink:0}}>{u.initials||"?"}</div>
                <div style={{flex:1,minWidth:120}}>
                  <div style={{fontSize:13,fontWeight:500}}>
                    {u.name||"(no name)"}
                    {u.id===currentUser.id&&<span style={{fontSize:10,color:"var(--brand)",marginLeft:6}}>← you</span>}
                  </div>
                  <div style={{fontSize:10,color:"var(--text3)",marginTop:1}}>{u.permissions?.length||0} permissions</div>
                </div>
                {isAdmin&&u.id!==currentUser.id?(
                  <div style={{display:"flex",gap:6,alignItems:"center"}}>
                    <select
                      className="form-input"
                      style={{fontSize:11,padding:"3px 6px",width:100}}
                      value={u.role}
                      disabled={saving===u.id}
                      onChange={e=>changeRole(u.id,e.target.value)}
                    >
                      <option value="viewer">Viewer</option>
                      <option value="manager">Manager</option>
                      <option value="admin">Admin</option>
                      <option value="client">Client</option>
                    </select>
                    <button className="btn btn-sm btn-ghost" style={{color:"#A32D2D",fontSize:11}} onClick={()=>removeUser(u.id,u.name)}>Remove</button>
                  </div>
                ):(
                  <span className={`badge ${rc[u.role]||"badge-gray"}`}>{u.role}</span>
                )}
              </div>
            ))
        }
      </div>
    </div>
  );
}

/* ═══ CLIENT PORTAL ═══ */
function ClientPortal({user,receivables,mpos,onLogout}){
  const clientName=user.name;
  const myRec=receivables.map(r=>({...r,status:computeStatus(r)})).filter(r=>r.client===clientName);
  const myMpos=mpos.filter(m=>m.client===clientName);
  const tB=myRec.reduce((a,r)=>a+r.amount,0),tPd=myRec.reduce((a,r)=>a+r.paid,0);
  const [tab,setTab]=useState("overview");
  return(
    <div className="portal-wrap">
      <div className="portal-topbar"><div style={{display:"flex",alignItems:"center",gap:10}}><div className="logo-mark">MH</div><span style={{fontWeight:700,fontSize:15}}>MediaHub</span><span style={{color:"#aaa",fontSize:12}}>Client Portal</span></div><div style={{display:"flex",gap:8,alignItems:"center"}}><div style={{fontSize:12,color:"#666"}}>{user.name}</div><button className="btn btn-sm btn-ghost" onClick={onLogout}>Sign out</button></div></div>
      <div className="portal-content">
        <div className="portal-welcome"><div style={{fontSize:13,opacity:.8,marginBottom:4}}>Welcome back 👋</div><div style={{fontSize:22,fontWeight:700,marginBottom:4}}>{clientName}</div><div style={{fontSize:13,opacity:.8}}>{new Date().toLocaleDateString("en-NG",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</div></div>
        <div className="stat-grid" style={{gridTemplateColumns:"repeat(3,1fr)"}}>
          <div className="portal-card"><div className="stat-label">Active Campaigns</div><div className="stat-value">{myMpos.filter(m=>m.status==="active").length}</div></div>
          <div className="portal-card"><div className="stat-label">Outstanding</div><div className="stat-value" style={{color:"#A32D2D"}}>{fmtK(tB-tPd)}</div></div>
          <div className="portal-card"><div className="stat-label">Total Paid</div><div className="stat-value" style={{color:"#3B6D11"}}>{fmtK(tPd)}</div></div>
        </div>
        <div className="tabs">{["overview","campaigns","invoices"].map(t=><button key={t} className={`tab ${tab===t?"active":""}`} onClick={()=>setTab(t)}>{t}</button>)}</div>
        {tab==="overview"&&<div className="portal-card"><div className="card-header"><span className="card-title">Payment Summary</span></div><div style={{display:"flex",justifyContent:"space-between",fontSize:12,color:"#666",marginBottom:4}}><span>Progress</span><span>{tB>0?Math.round(tPd/tB*100):0}%</span></div><div className="progress-bar" style={{height:10}}><div className="progress-fill" style={{width:tB>0?`${Math.round(tPd/tB*100)}%`:"0%"}}/></div><div style={{display:"flex",justifyContent:"space-between",marginTop:16,fontSize:12}}><div><div style={{color:"#999"}}>Billed</div><div style={{fontWeight:600}}>{fmt(tB)}</div></div><div style={{textAlign:"center"}}><div style={{color:"#999"}}>Paid</div><div style={{fontWeight:600,color:"#3B6D11"}}>{fmt(tPd)}</div></div><div style={{textAlign:"right"}}><div style={{color:"#999"}}>Balance</div><div style={{fontWeight:600,color:"#A32D2D"}}>{fmt(tB-tPd)}</div></div></div></div>}
        {tab==="campaigns"&&<div className="portal-card"><div className="card-header"><span className="card-title">Campaigns</span></div>{myMpos.map(m=><div key={m.id} style={{padding:"12px 0",borderBottom:"0.5px solid #eee",display:"flex",justifyContent:"space-between",flexWrap:"wrap",gap:8}}><div><div style={{fontWeight:500,fontSize:13}}>{m.campaign}</div><div style={{fontSize:11,color:"#888"}}>{m.start}→{m.end} · {m.vendor}</div></div><div style={{display:"flex",gap:8,alignItems:"center"}}><span style={{fontWeight:600}}>{fmt(m.amount)}</span><SBadge s={m.status}/></div></div>)}</div>}
        {tab==="invoices"&&<div className="portal-card"><div className="card-header"><span className="card-title">Invoices</span></div><div style={{overflowX:"auto"}}><table style={{minWidth:400}}><thead><tr><th>Invoice</th><th>Amount</th><th>Paid</th><th>Balance</th><th>Due</th><th>Status</th></tr></thead><tbody>{myRec.map(r=><tr key={r.id}><td style={{fontFamily:"monospace",fontWeight:500}}>{r.id}</td><td>{fmt(r.amount)}</td><td style={{color:"#3B6D11"}}>{fmt(r.paid)}</td><td style={{color:r.amount-r.paid>0?"#A32D2D":"#3B6D11",fontWeight:500}}>{fmt(r.amount-r.paid)}</td><td style={{fontSize:12,color:r.status==="overdue"?"#A32D2D":"inherit"}}>{r.due}</td><td><SBadge s={r.status}/></td></tr>)}</tbody></table></div></div>}
      </div>
    </div>
  );
}

/* ═══ GLOBAL SEARCH ═══ */
function GlobalSearch({mpos,clients,receivables,payables,onNavigate,onClose}){
  const [q,setQ]=useState("");const ref=useRef(null);
  useEffect(()=>{ref.current?.focus();},[]);
  useEffect(()=>{const h=e=>e.key==="Escape"&&onClose();document.addEventListener("keydown",h);return()=>document.removeEventListener("keydown",h);},[onClose]);
  const lR=receivables.map(r=>({...r,status:computeStatus(r)}));
  const results=useMemo(()=>{if(q.trim().length<2)return null;const lq=q.toLowerCase();return{mpos:mpos.filter(m=>`${m.id}${m.client}${m.campaign}`.toLowerCase().includes(lq)).slice(0,5),clients:clients.filter(c=>`${c.name}${c.contact}`.toLowerCase().includes(lq)).slice(0,4),invoices:lR.filter(r=>`${r.id}${r.client}`.toLowerCase().includes(lq)).slice(0,4)};},[q,mpos,clients,receivables]);
  const total=results?Object.values(results).reduce((a,v)=>a+v.length,0):0;
  const go=page=>{onNavigate(page);onClose();};
  return(
    <div className="gsearch-bg" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="gsearch-box">
        <div className="gsearch-input-wrap"><span style={{fontSize:18,color:"var(--text3)"}}>⌕</span><input ref={ref} className="gsearch-input" placeholder="Search MPOs, clients, invoices…" value={q} onChange={e=>setQ(e.target.value)}/><button className="btn btn-sm btn-ghost" onClick={onClose}>Esc</button></div>
        <div className="gsearch-results">
          {!results&&<div style={{padding:"16px 20px",fontSize:12,color:"var(--text3)",textAlign:"center"}}>Type at least 2 characters to search</div>}
          {results&&total===0&&<div style={{padding:"16px 20px",fontSize:12,color:"var(--text3)",textAlign:"center"}}>No results for "{q}"</div>}
          {results?.mpos?.length>0&&(<div style={{padding:"8px 0",borderBottom:"var(--border)"}}><div className="gsearch-section-label">MPOs</div>{results.mpos.map(m=><div key={m.id} className="gsearch-item" onClick={()=>go("mpo")}><div className="gsearch-icon" style={{background:"var(--brand-light)"}}>◈</div><div style={{flex:1}}><div style={{fontWeight:500,fontSize:13}}>{m.id} — {m.campaign}</div><div style={{fontSize:11,color:"var(--text3)"}}>{m.client} · {fmtK(m.amount)}</div></div><SBadge s={m.status}/></div>)}</div>)}
          {results?.clients?.length>0&&(<div style={{padding:"8px 0",borderBottom:"var(--border)"}}><div className="gsearch-section-label">Clients</div>{results.clients.map(c=><div key={c.id} className="gsearch-item" onClick={()=>go("clients")}><div className="gsearch-icon" style={{background:"#EEEDFE",fontSize:11,fontWeight:700,color:"#3C3489"}}>{c.name.slice(0,2)}</div><div style={{flex:1}}><div style={{fontWeight:500,fontSize:13}}>{c.name}</div><div style={{fontSize:11,color:"var(--text3)"}}>{c.industry}</div></div><span className={`badge ${c.type==="Client"?"badge-purple":"badge-blue"}`}>{c.type}</span></div>)}</div>)}
          {results?.invoices?.length>0&&(<div style={{padding:"8px 0"}}><div className="gsearch-section-label">Invoices</div>{results.invoices.map(r=><div key={r.id} className="gsearch-item" onClick={()=>go("finance")}><div className="gsearch-icon" style={{background:"#EAF3DE"}}>💰</div><div style={{flex:1}}><div style={{fontWeight:500,fontSize:13}}>{r.id} — {r.client}</div><div style={{fontSize:11,color:"var(--text3)"}}>{fmtK(r.amount)} · Due {r.due}</div></div><SBadge s={r.status}/></div>)}</div>)}
        </div>
        <div style={{padding:"10px 20px",borderTop:"var(--border)",display:"flex",gap:16,fontSize:11,color:"var(--text3)"}}><span>↵ navigate</span><span>Esc close</span>{total>0&&<span style={{marginLeft:"auto"}}>{total} result{total!==1?"s":""}</span>}</div>
      </div>
    </div>
  );
}

// LoginScreen removed — replaced by AuthScreen (Supabase email+password auth)

/* ══════════════════════════════════════════════════
   S6-3: MULTI-AGENCY WORKSPACES
══════════════════════════════════════════════════ */
const WORKSPACES = [
  { id:"ws1", name:"MediaHub Nigeria",   abbr:"MH", color:"#534AB7", plan:"Pro",    country:"🇳🇬", tagline:"Your primary workspace", mpos:6, clients:6, users:3 },
  { id:"ws2", name:"PanAfrica Media",    abbr:"PA", color:"#185FA5", plan:"Starter",country:"🇬🇭", tagline:"Ghana & West Africa campaigns", mpos:3, clients:4, users:2 },
  { id:"ws3", name:"East Africa Bureau", abbr:"EA", color:"#3B6D11", plan:"Starter",country:"🇰🇪", tagline:"Kenya, Uganda, Tanzania accounts", mpos:2, clients:3, users:2 },
];

function AgencySwitcher({ current, onSwitch, onClose, currentUserId }) {
  const [workspaces, setWorkspaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(null);

  useEffect(()=>{
    supabase.from("workspaces").select("id,name,brand_color,plan")
      .then(({data})=>{ if(data) setWorkspaces(data); setLoading(false); });
  },[]);

  const switchTo = async(ws) => {
    if(ws.id === current) { onClose(); return; }
    setSwitching(ws.id);
    await supabase.from("profiles").update({workspace_id: ws.id}).eq("id", currentUserId);
    const abbr = ws.name.split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase();
    onSwitch({ id:ws.id, name:ws.name, color:ws.brand_color||"#534AB7", abbr, plan:ws.plan });
    onClose();
    window.location.reload(); // reload so all table hooks re-fetch for new workspace
  };

  return (
    <div className="agency-switcher-bg" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="agency-switcher">
        <div className="agency-switcher-header">
          <div style={{fontWeight:700,fontSize:16,color:"var(--text)"}}>Switch Workspace</div>
          <div style={{fontSize:12,color:"var(--text3)",marginTop:3}}>Each workspace has isolated data, branding & users</div>
        </div>
        {loading
          ? <div style={{padding:"24px",textAlign:"center",color:"var(--text3)",fontSize:12}}>Loading workspaces…</div>
          : workspaces.map(ws=>{
              const abbr=ws.name.split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase();
              const isCurrent=ws.id===current;
              return(
                <div key={ws.id} className={`agency-card ${isCurrent?"active":""}`}
                  onClick={()=>switchTo(ws)}
                  style={{opacity:switching&&switching!==ws.id?0.5:1}}>
                  <div className="agency-logo" style={{background:ws.brand_color||"#534AB7"}}>{abbr}</div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                      <span style={{fontWeight:600,fontSize:14,color:"var(--text)"}}>{ws.name}</span>
                      {isCurrent&&<span className="agency-badge">● Current</span>}
                    </div>
                    <div style={{display:"flex",gap:8,marginTop:4}}>
                      <span className={`badge ${ws.plan==="pro"?"badge-purple":"badge-blue"}`} style={{fontSize:9,padding:"1px 6px",textTransform:"capitalize"}}>{ws.plan||"free"}</span>
                    </div>
                  </div>
                  {switching===ws.id
                    ? <span style={{fontSize:12,color:"var(--text3)"}}>…</span>
                    : isCurrent
                      ? <span style={{fontSize:18,color:"var(--brand)"}}>✓</span>
                      : <span style={{fontSize:12,color:"var(--text3)"}}>Switch →</span>}
                </div>
              );
            })
        }
        <div style={{padding:"12px 20px",borderTop:"var(--border)",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span style={{fontSize:11,color:"var(--text3)"}}>Workspaces are isolated — switching reloads the app</span>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   S6-1: COLLABORATION — COMMENTS & ACTIVITY FEED
══════════════════════════════════════════════════ */
const TEAM_NAMES = ["Amaka","Bolu","Chidi"];

function parseMentions(text) {
  // Replace @Name with styled span
  return text.split(/(@\w+)/g).map((part,i) =>
    part.startsWith("@")
      ? <span key={i} className="mention">{part}</span>
      : part
  );
}

function CommentsPanel({ entityId, entityLabel, comments, currentUser, onAddComment, onClose }) {
  const [text, setText] = useState("");
  const [showMentions, setShowMentions] = useState(false);
  const [mentionFilter, setMentionFilter] = useState("");
  const listRef = useRef(null);

  const entityComments = (comments[entityId] || []);

  useEffect(() => {
    if(listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [entityComments.length]);

  const handleInput = e => {
    const val = e.target.value;
    setText(val);
    const atIdx = val.lastIndexOf("@");
    if(atIdx >= 0 && atIdx === val.length - 1) { setShowMentions(true); setMentionFilter(""); }
    else if(atIdx >= 0 && !val.slice(atIdx+1).includes(" ")) { setShowMentions(true); setMentionFilter(val.slice(atIdx+1)); }
    else { setShowMentions(false); }
  };

  const insertMention = name => {
    const atIdx = text.lastIndexOf("@");
    setText(text.slice(0, atIdx) + "@" + name + " ");
    setShowMentions(false);
  };

  const submit = () => {
    if(!text.trim()) return;
    onAddComment(entityId, {
      id: `c${Date.now()}`,
      userId: currentUser.id,
      userName: currentUser.name,
      initials: currentUser.initials,
      color: currentUser.color,
      text: text.trim(),
      ts: tsNow(),
    });
    setText("");
  };

  const filteredMentions = TEAM_NAMES.filter(n =>
    n.toLowerCase().startsWith(mentionFilter.toLowerCase()) && n !== currentUser.name.split(" ")[0]
  );

  return (
    <div style={{display:"flex",flexDirection:"column",height:"100%"}}>
      <div style={{fontWeight:600,fontSize:14,marginBottom:4,color:"var(--text)"}}>💬 {entityLabel}</div>
      <div style={{fontSize:11,color:"var(--text3)",marginBottom:14}}>{entityComments.length} comment{entityComments.length!==1?"s":""} · Type @Name to mention a teammate</div>
      <div ref={listRef} style={{flex:1,overflowY:"auto",minHeight:120,maxHeight:320}}>
        {entityComments.length===0 && (
          <div style={{textAlign:"center",padding:"28px 0",color:"var(--text3)",fontSize:12}}>
            <div style={{fontSize:28,marginBottom:8}}>💬</div>
            No comments yet. Start the conversation.
          </div>
        )}
        {entityComments.map(c=>(
          <div key={c.id} className="comment-item" style={{flexDirection:c.userId===currentUser.id?"row-reverse":"row"}}>
            <div style={{width:28,height:28,borderRadius:"50%",background:c.color,display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:700,color:"#fff",flexShrink:0}}>{c.initials}</div>
            <div style={{flex:1,maxWidth:"85%"}}>
              <div className={`comment-bubble ${c.userId===currentUser.id?"own":""}`}>
                {parseMentions(c.text)}
              </div>
              <div className="comment-meta" style={{textAlign:c.userId===currentUser.id?"right":"left"}}>{c.userName.split(" ")[0]} · {c.ts}</div>
            </div>
          </div>
        ))}
      </div>
      <div style={{position:"relative",paddingTop:12,borderTop:"var(--border)",marginTop:8}}>
        {showMentions && filteredMentions.length > 0 && (
          <div className="mention-list">
            {filteredMentions.map(n=>(
              <div key={n} className="mention-opt" onClick={()=>insertMention(n)}>
                <div style={{width:24,height:24,borderRadius:"50%",background:"var(--brand)",display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontSize:10,fontWeight:700}}>{n[0]}</div>
                <span>@{n}</span>
              </div>
            ))}
          </div>
        )}
        <div style={{display:"flex",gap:8,alignItems:"flex-end"}}>
          <textarea
            className="comment-input"
            placeholder="Add a comment… (@mention to notify)"
            value={text}
            onChange={handleInput}
            onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();submit();}}}
            rows={1}
          />
          <button className="btn btn-primary btn-sm" onClick={submit} disabled={!text.trim()} style={{flexShrink:0,height:38}}>Post</button>
        </div>
        <div style={{fontSize:10,color:"var(--text3)",marginTop:4}}>Enter to post · Shift+Enter for new line</div>
      </div>
    </div>
  );
}


/* ══════════════════════════════════════════════════
   S6-2: PWA — SERVICE WORKER + MANIFEST + INSTALL
══════════════════════════════════════════════════ */
function usePWA() {
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  useEffect(() => {
    // Offline detection
    const goOffline = () => setIsOffline(true);
    const goOnline  = () => setIsOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online",  goOnline);

    // Capture install prompt
    const handler = e => { e.preventDefault(); setInstallPrompt(e); };
    window.addEventListener("beforeinstallprompt", handler);

    // Already installed?
    if(window.matchMedia("(display-mode: standalone)").matches) setIsInstalled(true);

    // Service worker is registered by vite-plugin-pwa (Workbox) at build time.
    // No inline blob SW needed here.

    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online",  goOnline);
      window.removeEventListener("beforeinstallprompt", handler);
    };
  }, []);

  const install = async () => {
    if(!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if(outcome === "accepted") setIsInstalled(true);
    setInstallPrompt(null);
  };

  return { installPrompt, isInstalled, isOffline, install };
}

/* ══════════════════════════════════════════════════
   S7-1: BUDGET MANAGEMENT
══════════════════════════════════════════════════ */
function variantForPct(pct) {
  if(pct > 100) return {cls:"variance-over",  label:"Over budget",  barColor:"#A32D2D"};
  if(pct >= 85) return {cls:"variance-near",  label:"Near limit",   barColor:"#F5A050"};
  return            {cls:"variance-under", label:"On track",    barColor:"#3B6D11"};
}

function BudgetCard({budget, mpos, payables}) {
  const mpo = mpos.find(m => m.id === budget.mpoId);
  const spent = payables.filter(p => p.mpo === budget.mpoId).reduce((a,p) => a+p.paid, 0);
  const pct = budget.budget > 0 ? Math.round(spent / budget.budget * 100) : 0;
  const remaining = budget.budget - spent;
  const v = variantForPct(pct);
  const fillColor = v.barColor;
  return (
    <div className={`budget-card ${pct>100?"over-budget":pct<85?"on-track":""}`}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8,flexWrap:"wrap",gap:6}}>
        <div>
          <div style={{fontWeight:600,fontSize:13,color:"var(--text)"}}>{budget.label}</div>
          <div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>{mpo?.channel||"—"} · {mpo?.start||""} → {mpo?.end||""}</div>
        </div>
        <span className={`variance-badge ${v.cls}`}>{pct>100?"▲":"●"} {v.label}</span>
      </div>
      <div className="budget-bar-wrap">
        <div className="budget-bar-fill" style={{width:`${Math.min(pct,100)}%`, background:fillColor}}/>
      </div>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:"var(--text3)",marginBottom:10}}>
        <span>{pct}% spent</span>
        <span>Alert at {budget.alertPct}%</span>
      </div>
      <div style={{display:"flex",gap:16,flexWrap:"wrap"}}>
        {[
          {l:"Budget",v:fmtK(budget.budget)},
          {l:"Spent",v:fmtK(spent),col:pct>100?"#A32D2D":"var(--text)"},
          {l:"Remaining",v:fmtK(Math.abs(remaining)),col:remaining<0?"#A32D2D":"#3B6D11"},
          {l:"Utilisation",v:`${pct}%`},
        ].map(s=>(
          <div key={s.l} style={{minWidth:70}}>
            <div style={{fontSize:10,color:"var(--text3)",textTransform:"uppercase",letterSpacing:".4px"}}>{s.l}</div>
            <div style={{fontSize:14,fontWeight:600,color:s.col||"var(--text)",marginTop:2}}>{s.v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

const BudgetsPage = React.memo(function BudgetsPage({budgets,setBudgets,mpos,payables,toast,user,addAudit}) {
  const [showForm,setShowForm]=useState(false);
  const [form,setForm]=useState({mpoId:"",budget:"",alertPct:80});
  const [errs,setErrs]=useState({});
  const canEdit = user.permissions.includes("mpo");

  // Compute global alerts
  const overBudget = budgets.filter(b => {
    const spent = payables.filter(p=>p.mpo===b.mpoId).reduce((a,p)=>a+p.paid,0);
    return spent > b.budget;
  });
  const nearLimit = budgets.filter(b => {
    const spent = payables.filter(p=>p.mpo===b.mpoId).reduce((a,p)=>a+p.paid,0);
    const pct = b.budget>0?spent/b.budget*100:0;
    return pct>=b.alertPct && pct<=100;
  });

  const totalBudget = budgets.reduce((a,b)=>a+b.budget,0);
  const totalSpent  = budgets.reduce((a,b)=>{
    const spent=payables.filter(p=>p.mpo===b.mpoId).reduce((s,p)=>s+p.paid,0);
    return a+spent;
  },0);
  const totalPct = totalBudget>0?Math.round(totalSpent/totalBudget*100):0;

  const val=()=>{const e={};if(!form.mpoId)e.mpoId="Required";if(!form.budget||isNaN(form.budget)||Number(form.budget)<=0)e.budget="Required";setErrs(e);return!Object.keys(e).length;};
  const save=()=>{
    if(!val())return;
    const mpo=mpos.find(m=>m.id===form.mpoId);
    const newB={id:`B${String(Date.now()).slice(-6)}`,mpoId:form.mpoId,label:`${mpo?.campaign||form.mpoId} — ${mpo?.client||""}`,budget:Number(form.budget),alertPct:Number(form.alertPct)||80};
    setBudgets(p=>[...p.filter(b=>b.mpoId!==form.mpoId),newB]);
    addAudit("set budget","Budget",newB.id,`Set ${fmtK(Number(form.budget))} budget for ${form.mpoId}`,"create");
    toast("Budget saved");setShowForm(false);setForm({mpoId:"",budget:"",alertPct:80});
  };
  const delBudget=id=>{if(!confirm("Remove budget?"))return;setBudgets(p=>p.filter(b=>b.id!==id));toast("Budget removed","error");};

  return (
    <div>
      {showForm&&(
        <div className="modal-bg" onClick={e=>e.target===e.currentTarget&&setShowForm(false)}>
          <div className="modal">
            <div className="modal-header"><span className="modal-title">Set Campaign Budget</span><button className="close-btn" onClick={()=>setShowForm(false)}>✕</button></div>
            <div className="form-row"><label className="form-label">MPO / Campaign</label>
              <select className={`form-input ${errs.mpoId?"error":""}`} value={form.mpoId} onChange={e=>setForm(f=>({...f,mpoId:e.target.value}))}>
                <option value="">— Select MPO —</option>
                {mpos.map(m=><option key={m.id} value={m.id}>{m.id} · {m.campaign} ({m.client})</option>)}
              </select>
              {errs.mpoId&&<div className="form-error">{errs.mpoId}</div>}
            </div>
            <div className="form-grid">
              <div className="form-row"><label className="form-label">Budget Amount (₦)</label>
                <input type="number" min="0" className={`form-input ${errs.budget?"error":""}`} value={form.budget} onChange={e=>setForm(f=>({...f,budget:e.target.value}))}/>
                {errs.budget&&<div className="form-error">{errs.budget}</div>}
              </div>
              <div className="form-row"><label className="form-label">Alert threshold (%)</label>
                <input type="number" min="1" max="100" className="form-input" value={form.alertPct} onChange={e=>setForm(f=>({...f,alertPct:e.target.value}))}/>
              </div>
            </div>
            {form.budget&&!isNaN(form.budget)&&<p style={{fontSize:12,color:"var(--text3)",marginBottom:12}}>Budget: {fmtK(Number(form.budget))} · Alert at {form.alertPct}% = {fmtK(Number(form.budget)*Number(form.alertPct)/100)}</p>}
            <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:8}}><button className="btn" onClick={()=>setShowForm(false)}>Cancel</button><button className="btn btn-primary" onClick={save}>Save Budget</button></div>
          </div>
        </div>
      )}

      {overBudget.length>0&&(
        <div className="budget-alert-banner">
          <span style={{fontSize:16}}>⚠</span>
          <span><strong>{overBudget.length} campaign{overBudget.length!==1?"s":""} over budget:</strong> {overBudget.map(b=>b.label.split("—")[0].trim()).join(", ")}</span>
        </div>
      )}
      {nearLimit.length>0&&(
        <div style={{background:"#FAEEDA",border:"0.5px solid #F5C97A",borderRadius:"var(--radius-md)",padding:"10px 14px",display:"flex",alignItems:"center",gap:10,fontSize:12,color:"#854F0B",marginBottom:12}}>
          <span style={{fontSize:16}}>◉</span>
          <span><strong>{nearLimit.length} campaign{nearLimit.length!==1?"s":""} near limit:</strong> {nearLimit.map(b=>b.label.split("—")[0].trim()).join(", ")}</span>
        </div>
      )}

      <div className="stat-grid" style={{gridTemplateColumns:"repeat(4,1fr)",marginBottom:20}}>
        {[
          {l:"Total Budget",v:fmtK(totalBudget)},
          {l:"Total Spent",v:fmtK(totalSpent),col:totalPct>100?"#A32D2D":"var(--text)"},
          {l:"Remaining",v:fmtK(Math.abs(totalBudget-totalSpent)),col:totalBudget-totalSpent<0?"#A32D2D":"#3B6D11"},
          {l:"Utilisation",v:`${totalPct}%`,col:totalPct>100?"#A32D2D":totalPct>=85?"#854F0B":"#3B6D11"},
        ].map(s=><div key={s.l} className="stat-card"><div className="stat-label">{s.l}</div><div className="stat-value" style={{color:s.col||"var(--text)"}}>{s.v}</div></div>)}
      </div>

      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:8}}>
        <div style={{fontWeight:500,fontSize:14}}>{budgets.length} campaign budgets</div>
        {canEdit&&<button className="btn btn-primary" onClick={()=>setShowForm(true)}>+ Set Budget</button>}
      </div>

      {budgets.length===0&&(
        <div className="card" style={{textAlign:"center",padding:48,color:"var(--text3)"}}>
          <div style={{fontSize:40,marginBottom:12}}>📊</div>
          <div style={{fontWeight:500,marginBottom:4}}>No budgets set yet</div>
          <div style={{fontSize:12,marginBottom:16}}>Assign budgets to campaigns to track spend and get alerts</div>
          {canEdit&&<button className="btn btn-primary" onClick={()=>setShowForm(true)}>Set first budget</button>}
        </div>
      )}

      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(320px,1fr))",gap:14}}>
        {budgets.map(b=>(
          <div key={b.id} style={{position:"relative"}}>
            <BudgetCard budget={b} mpos={mpos} payables={payables}/>
            {canEdit&&<button className="btn btn-sm btn-ghost" style={{position:"absolute",top:14,right:14,color:"var(--text3)",fontSize:11}} onClick={()=>delBudget(b.id)}>✕</button>}
          </div>
        ))}
      </div>
    </div>
  );
});

/* ══════════════════════════════════════════════════
   S7-2: CLIENT ONBOARDING WIZARD
══════════════════════════════════════════════════ */
const WIZARD_STEPS = [
  {id:"client",  label:"Client"},
  {id:"campaign",label:"Campaign"},
  {id:"invoice", label:"Invoice"},
  {id:"review",  label:"Review"},
  {id:"done",    label:"Launch"},
];

const OnboardingWizard = React.memo(function OnboardingWizard({onClose, onComplete, clients, mpos, settings, currentUser}) {
  const [step,setStep]=useState(0);
  const [launched,setLaunched]=useState(false);
  const dCcy = settings.defaultCurrency||"NGN";

  const [clientData,setClientData]=useState({name:"",industry:"",contact:"",email:"",phone:""});
  const [campaignData,setCampaignData]=useState({campaign:"",vendor:"",channel:"TV",amount:"",start:"",end:"",currency:dCcy});
  const [invoiceData,setInvoiceData]=useState({amount:"",due:"",sendNow:true});
  const [errs,setErrs]=useState({});

  const setC = (field,val) => setClientData(p=>({...p,[field]:val}));
  const setCamp = (field,val) => setCampaignData(p=>({...p,[field]:val}));
  const setInv = (field,val) => setInvoiceData(p=>({...p,[field]:val}));

  const validateStep = () => {
    const e={};
    if(step===0){if(!clientData.name.trim())e.name="Client name required";if(clientData.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientData.email))e.email="Invalid email";}
    if(step===1){if(!campaignData.campaign.trim())e.campaign="Campaign name required";if(!campaignData.vendor.trim())e.vendor="Vendor required";if(!campaignData.amount||isNaN(campaignData.amount)||Number(campaignData.amount)<=0)e.amount="Amount required";if(campaignData.start&&campaignData.end&&campaignData.start>campaignData.end)e.end="End must be after start";}
    if(step===2){if(invoiceData.amount&&(isNaN(invoiceData.amount)||Number(invoiceData.amount)<=0))e.invAmount="Invalid amount";}
    setErrs(e);
    return Object.keys(e).length===0;
  };

  const next=()=>{ if(validateStep()) setStep(s=>Math.min(s+1,4)); };
  const back=()=>{ setErrs({}); setStep(s=>Math.max(s-1,0)); };

  const launch=()=>{
    const newClientId = "C"+String(Math.max(0,...clients.filter(c=>c.id.startsWith("C")).map(c=>parseInt(c.id.slice(1))||0))+1).padStart(3,"0");
    const newMpoId = "MPO-"+String(Math.max(0,...mpos.map(m=>parseInt(m.id.replace("MPO-",""))||0))+1).padStart(3,"0");
    const newInvId = "INV-"+String(Date.now()).slice(-4);
    onComplete({
      client:{id:newClientId,...clientData,type:"Client",spend:Number(campaignData.amount)||0,status:"active"},
      mpo:{id:newMpoId,client:clientData.name,vendor:campaignData.vendor,campaign:campaignData.campaign,amount:Number(campaignData.amount),status:"active",start:campaignData.start||new Date().toISOString().slice(0,10),end:campaignData.end||"",exec:"on-track",channel:campaignData.channel,currency:campaignData.currency,docs:[]},
      invoice: invoiceData.amount ? {id:newInvId,client:clientData.name,mpo:newMpoId,amount:Number(invoiceData.amount),due:invoiceData.due||new Date(Date.now()+30*864e5).toISOString().slice(0,10),paid:0,wfStatus:"draft",currency:campaignData.currency,docs:[]} : null,
    });
    setLaunched(true);
    setStep(4);
  };

  const StepDots=()=>(
    <div className="wizard-steps">
      {WIZARD_STEPS.slice(0,4).map((s,i)=>(
        <Fragment key={s.id}>
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:4}}>
            <div className={`wizard-step-dot ${i<step?"done":i===step?"active":"pending"}`}>{i<step?"✓":i+1}</div>
            <span style={{fontSize:9,color:i<=step?"var(--brand)":"var(--text3)",fontWeight:i===step?600:400}}>{s.label}</span>
          </div>
          {i<3&&<div className={`wizard-step-line ${i<step?"done":""}`}/>}
        </Fragment>
      ))}
    </div>
  );

  return (
    <div className="wizard-bg" onClick={e=>e.target===e.currentTarget&&!launched&&onClose()}>
      <div className="wizard">
        {!launched ? (
          <>
            <div className="wizard-header">
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
                <div style={{fontWeight:700,fontSize:17,color:"var(--text)"}}>✦ Client Onboarding</div>
                <button className="close-btn" onClick={onClose}>✕</button>
              </div>
              <StepDots/>
            </div>
            <div className="wizard-body">

              {/* Step 0: Client details */}
              {step===0&&(
                <div>
                  <div className="wizard-section-title">Tell us about the client</div>
                  <div className="wizard-section-sub">Basic details — you can always update these later</div>
                  <div className="form-row"><label className="form-label">Company Name *</label><input className={`form-input ${errs.name?"error":""}`} value={clientData.name} onChange={e=>setC("name",e.target.value)} placeholder="e.g. Zenith Bank"/>{errs.name&&<div className="form-error">{errs.name}</div>}</div>
                  <div className="form-grid">
                    <div className="form-row"><label className="form-label">Industry</label><input className="form-input" value={clientData.industry} onChange={e=>setC("industry",e.target.value)} placeholder="Banking, Telecom…"/></div>
                    <div className="form-row"><label className="form-label">Contact Name</label><input className="form-input" value={clientData.contact} onChange={e=>setC("contact",e.target.value)} placeholder="Full name"/></div>
                  </div>
                  <div className="form-grid">
                    <div className="form-row"><label className="form-label">Email</label><input type="email" className={`form-input ${errs.email?"error":""}`} value={clientData.email} onChange={e=>setC("email",e.target.value)} placeholder="contact@company.com"/>{errs.email&&<div className="form-error">{errs.email}</div>}</div>
                    <div className="form-row"><label className="form-label">Phone</label><input className="form-input" value={clientData.phone} onChange={e=>setC("phone",e.target.value)} placeholder="+234 …"/></div>
                  </div>
                </div>
              )}

              {/* Step 1: Campaign */}
              {step===1&&(
                <div>
                  <div className="wizard-section-title">Set up the first campaign</div>
                  <div className="wizard-section-sub">Create an MPO for {clientData.name||"this client"}</div>
                  <div className="form-row"><label className="form-label">Campaign Name *</label><input className={`form-input ${errs.campaign?"error":""}`} value={campaignData.campaign} onChange={e=>setCamp("campaign",e.target.value)} placeholder="e.g. Q3 Brand Launch"/>{errs.campaign&&<div className="form-error">{errs.campaign}</div>}</div>
                  <div className="form-grid">
                    <div className="form-row"><label className="form-label">Vendor / Media House *</label><input className={`form-input ${errs.vendor?"error":""}`} value={campaignData.vendor} onChange={e=>setCamp("vendor",e.target.value)} placeholder="Channels TV…"/>{errs.vendor&&<div className="form-error">{errs.vendor}</div>}</div>
                    <div className="form-row"><label className="form-label">Channel</label><select className="form-input" value={campaignData.channel} onChange={e=>setCamp("channel",e.target.value)}><option>TV</option><option>Print</option><option>Radio</option><option>Digital</option></select></div>
                  </div>
                  <div className="form-grid">
                    <div className="form-row"><label className="form-label">Campaign Value *</label><input type="number" min="0" className={`form-input ${errs.amount?"error":""}`} value={campaignData.amount} onChange={e=>setCamp("amount",e.target.value)}/>{errs.amount&&<div className="form-error">{errs.amount}</div>}</div>
                    <div className="form-row"><label className="form-label">Currency</label><select className="form-input" value={campaignData.currency} onChange={e=>setCamp("currency",e.target.value)}>{Object.entries(CURRENCIES).map(([k,v])=><option key={k} value={k}>{v.flag} {k}</option>)}</select></div>
                  </div>
                  <div className="form-grid">
                    <div className="form-row"><label className="form-label">Start Date</label><input type="date" className="form-input" value={campaignData.start} onChange={e=>setCamp("start",e.target.value)}/></div>
                    <div className="form-row"><label className="form-label">End Date</label><input type="date" className={`form-input ${errs.end?"error":""}`} value={campaignData.end} onChange={e=>setCamp("end",e.target.value)}/>{errs.end&&<div className="form-error">{errs.end}</div>}</div>
                  </div>
                  {campaignData.amount&&!isNaN(campaignData.amount)&&<p style={{fontSize:12,color:"var(--text3)"}}>Value: {fmtCcy(Number(campaignData.amount),campaignData.currency,"NGN")}</p>}
                </div>
              )}

              {/* Step 2: Invoice */}
              {step===2&&(
                <div>
                  <div className="wizard-section-title">Create an opening invoice</div>
                  <div className="wizard-section-sub">Optional — skip if billing comes later</div>
                  <div className="form-row" style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"10px 0",borderBottom:"var(--border)"}}>
                    <div><div style={{fontSize:13,fontWeight:500,color:"var(--text)"}}>Generate invoice now</div><div style={{fontSize:11,color:"var(--text3)"}}>Creates a Draft invoice linked to this campaign</div></div>
                    <div className="toggle-pill" style={{background:invoiceData.sendNow?"var(--brand)":"var(--bg3)"}} onClick={()=>setInv("sendNow",!invoiceData.sendNow)}>
                      <div className="toggle-thumb" style={{left:invoiceData.sendNow?20:3}}/>
                    </div>
                  </div>
                  {invoiceData.sendNow&&(
                    <div style={{marginTop:16}}>
                      <div className="form-grid">
                        <div className="form-row"><label className="form-label">Invoice Amount</label><input type="number" min="0" className={`form-input ${errs.invAmount?"error":""}`} value={invoiceData.amount} placeholder={campaignData.amount} onChange={e=>setInv("amount",e.target.value)}/>{errs.invAmount&&<div className="form-error">{errs.invAmount}</div>}<div style={{fontSize:11,color:"var(--text3)",marginTop:3}}>Leave blank to use campaign value</div></div>
                        <div className="form-row"><label className="form-label">Due Date</label><input type="date" className="form-input" value={invoiceData.due} onChange={e=>setInv("due",e.target.value)}/></div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Step 3: Review */}
              {step===3&&(
                <div>
                  <div className="wizard-section-title">Review before launching</div>
                  <div className="wizard-section-sub">Everything looks good? Hit Launch to create all records.</div>
                  <div style={{background:"var(--bg3)",borderRadius:"var(--radius-lg)",padding:"14px 16px",marginBottom:12}}>
                    <div style={{fontSize:11,color:"var(--brand)",fontWeight:700,textTransform:"uppercase",letterSpacing:".5px",marginBottom:10}}>Client</div>
                    {[["Name",clientData.name],["Industry",clientData.industry||"—"],["Contact",clientData.contact||"—"],["Email",clientData.email||"—"]].map(([l,v])=><div key={l} className="review-row"><span className="review-label">{l}</span><span className="review-value">{v}</span></div>)}
                  </div>
                  <div style={{background:"var(--bg3)",borderRadius:"var(--radius-lg)",padding:"14px 16px",marginBottom:12}}>
                    <div style={{fontSize:11,color:"var(--brand)",fontWeight:700,textTransform:"uppercase",letterSpacing:".5px",marginBottom:10}}>Campaign MPO</div>
                    {[["Campaign",campaignData.campaign],["Vendor",campaignData.vendor],["Channel",campaignData.channel],["Value",`${fmtCcy(Number(campaignData.amount)||0,campaignData.currency,"NGN")} (${campaignData.currency})`],["Period",`${campaignData.start||"TBD"} → ${campaignData.end||"TBD"}`]].map(([l,v])=><div key={l} className="review-row"><span className="review-label">{l}</span><span className="review-value">{v}</span></div>)}
                  </div>
                  {invoiceData.sendNow&&(
                    <div style={{background:"var(--bg3)",borderRadius:"var(--radius-lg)",padding:"14px 16px"}}>
                      <div style={{fontSize:11,color:"var(--brand)",fontWeight:700,textTransform:"uppercase",letterSpacing:".5px",marginBottom:10}}>Invoice (Draft)</div>
                      {[["Amount",fmtCcy(Number(invoiceData.amount||campaignData.amount)||0,campaignData.currency,"NGN")],["Due",invoiceData.due||"Net 30 from today"],["Status","Draft — advance to send"]].map(([l,v])=><div key={l} className="review-row"><span className="review-label">{l}</span><span className="review-value">{v}</span></div>)}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="wizard-footer">
              {step>0?<button className="btn btn-ghost" onClick={back}>← Back</button>:<button className="btn btn-ghost" onClick={onClose}>Cancel</button>}
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <span style={{fontSize:11,color:"var(--text3)"}}>Step {step+1} of 4</span>
                {step<3
                  ? <button className="btn btn-primary" onClick={next}>Next →</button>
                  : <button className="btn btn-primary" style={{background:"#3B6D11",borderColor:"#3B6D11"}} onClick={launch}>🚀 Launch Client</button>
                }
              </div>
            </div>
          </>
        ) : (
          <div className="wizard-body">
            <div className="launch-success">
              <div className="launch-icon">🚀</div>
              <div style={{fontSize:20,fontWeight:700,color:"var(--text)",marginBottom:8}}>Client launched!</div>
              <div style={{fontSize:13,color:"var(--text3)",marginBottom:24}}>
                <strong>{clientData.name}</strong> is now live in MediaHub.
                {invoiceData.sendNow&&" Draft invoice created and ready to advance."}
              </div>
              <div style={{display:"flex",gap:10,justifyContent:"center",flexWrap:"wrap"}}>
                <button className="btn btn-primary" onClick={onClose}>Go to Clients</button>
                <button className="btn" onClick={onClose}>Done</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

const NAV=[
  {id:"dashboard",      label:"Dashboard",      icon:"⬛", color:"#534AB7", section:"overview"},
  {id:"mpo",            label:"Scheduling",     icon:"📋", color:"#D85A30", section:"operations"},
  {id:"clients",        label:"Partners",       icon:"🤝", color:"#3B6D11", section:"operations"},
  {id:"crm",            label:"CRM",            icon:"👥", color:"#0E7C7B", section:"operations"},
  {id:"calendar",       label:"Calendar",       icon:"🗓️", color:"#185FA5", section:"operations"},
  {id:"finance",        label:"Finance",        icon:"💰", color:"#854F0B", section:"finance"},
  {id:"budgets",        label:"Budgets",        icon:"📊", color:"#3B6D11", section:"finance"},
  {id:"revenue-target", label:"Revenue Target", icon:"🎯", color:"#A32D2D", section:"finance"},
  {id:"reports",        label:"Reports",        icon:"📈", color:"#534AB7", section:"finance"},
  {id:"reminders",      label:"Reminders",      icon:"🔔", color:"#D85A30", section:"tools"},
  {id:"settings",       label:"Settings",       icon:"⚙️", color:"#666",    section:"tools"},
];
const SECTIONS={overview:"Overview",operations:"Operations",finance:"Finance",tools:"Tools"};
const PTITLES={dashboard:"Dashboard",mpo:"Media Scheduling",clients:"Clients & Vendors",crm:"CRM",calendar:"Campaign Calendar",finance:"Finance",budgets:"Budget Management","revenue-target":"Revenue Target",reports:"Reports",reminders:"Reminders",settings:"Settings",};
const MOBILE_NAV=[{id:"dashboard",label:"Home",icon:"■"},{id:"mpo",label:"MPOs",icon:"◈"},{id:"budgets",label:"Budgets",icon:"◐"},{id:"finance",label:"Finance",icon:"◎"},{id:"settings",label:"Settings",icon:"⚙"}];

// ── Column transform helpers ─────────────────────────────────────────────────
// DB snake_case → app camelCase (and back)
// Client mapper — converts between camelCase app model and snake_case DB columns
const toClient = r => r ? ({
  id: r.id, name: r.name, type: r.type, industry: r.industry||"",
  contact: r.contact||"", email: r.email||"", phone: r.phone||"",
  spend: r.spend||0, status: r.status||"active",
  address: r.address||"", regNumber: r.reg_number||"",
  contactPerson: r.contact_person||"", contactRole: r.contact_role||"",
  website: r.website||"", brands: r.brands||[],
  workspace_id: r.workspace_id,
}) : null;
// client_id (migration 029) is read but never written by the mappers below: the
// database triggers keep it in sync with the client/agency text, and manual links
// are made from CRM → Data links.
const fromClient = c => ({
  name: c.name, type: c.type, industry: c.industry||"",
  contact: c.contact||"", email: c.email||"", phone: c.phone||"",
  spend: c.spend||0, status: c.status||"active",
  address: c.address||"", reg_number: c.regNumber||"",
  contact_person: c.contactPerson||"", contact_role: c.contactRole||"",
  website: c.website||"", brands: c.brands||[],
});

const toMpo = r => r ? ({
  id: r.id, client: r.client, vendor: r.vendor, campaign: r.campaign,
  agency: r.agency || "", spots: r.spots || 0, rate: r.rate || 0,
  discount: r.volume_discount || 0, agencyCommission: r.agency_commission || 0,
  gross: r.gross || 0, net: r.net || 0, vat: r.vat || 0, total: r.total || 0, vatRate: r.vat_rate || 7.5,
  materialDuration: r.material_duration || 30,
  amount: r.amount, status: r.status, start: r.start_date, end: r.end_date,
  exec: r.exec_status, channel: r.channel, currency: r.currency,
  extraScheduleRows: r.extra_schedule_rows || [],
  docs: r.docs || [], workspace_id: r.workspace_id, clientId: r.client_id || "",
}) : null;
const fromMpo = m => ({
  client: m.client, vendor: m.vendor, campaign: m.campaign,
  agency: m.agency || "",
  spots: m.spots || 0, rate: m.rate || 0,
  volume_discount: m.discount || 0, agency_commission: m.agencyCommission || 0,
  gross: m.gross || 0, net: m.net || 0, vat: m.vat || 0, total: m.total || 0, vat_rate: m.vatRate || 7.5,
  material_duration: m.materialDuration || 30,
  amount: m.amount, status: m.status, start_date: m.start, end_date: m.end,
  exec_status: m.exec, channel: m.channel, currency: m.currency || "NGN",
  extra_schedule_rows: m.extraScheduleRows || [],
  docs: m.docs || [],
});

const toInvoice = r => r ? ({
  id: r.id, client: r.client, mpo: r.mpo_ref, amount: r.amount, paid: r.paid,
  due: r.due_date, wfStatus: r.wf_status, currency: r.currency,
  docs: r.docs || [], workspace_id: r.workspace_id, clientId: r.client_id || "",
}) : null;
const fromInvoice = inv => ({
  client: inv.client, mpo_ref: inv.mpo, amount: inv.amount, paid: inv.paid,
  due_date: inv.due, wf_status: inv.wfStatus || "draft", currency: inv.currency || "NGN",
  docs: inv.docs || [],
});

const toPayable = r => r ? ({
  id: r.id, vendor: r.vendor, mpo: r.mpo_ref, amount: r.amount, paid: r.paid,
  due: r.due_date, description: r.description, currency: r.currency,
  workspace_id: r.workspace_id,
}) : null;
const fromPayable = p => ({
  vendor: p.vendor, mpo_ref: p.mpo, amount: p.amount, paid: p.paid,
  due_date: p.due, description: p.description, currency: p.currency || "NGN",
});

const toBudget = r => r ? ({
  id: r.id, mpoId: r.mpo_id, budget: r.budget_amount, spent: r.spent_amount,
  alertPct: r.alert_pct, period: r.period, workspace_id: r.workspace_id,
}) : null;
const fromBudget = b => ({
  mpo_id: b.mpoId, budget_amount: b.budget, spent_amount: b.spent,
  alert_pct: b.alertPct, period: b.period,
});

const toAudit = r => r ? ({
  id: r.id, userId: r.user_id, userName: r.user_name, userColor: r.user_color,
  initials: r.initials, action: r.action, entity: r.entity, entityId: r.entity_id,
  detail: r.detail, tag: r.tag, ts: r.ts, workspace_id: r.workspace_id,
}) : null;

const toRo = r => {
  if(!r) return null;
  const ro={
    id: r.id, mpoId: r.mpo_id||"", client: r.client, vendor: r.vendor, clientId: r.client_id||"",
    campaign: r.campaign, channel: r.channel||"TV",
    programme: r.programme||"", materialTitle: r.material_title||"", materialDuration: normalizeRoMaterialDuration(r.material_duration),
    campaignMonth: r.campaign_month || (r.start_date ? String(r.start_date).slice(0,7) : ""),
    start: r.start_date, end: r.end_date,
    status: r.status||"draft", currency: r.currency||"NGN",
    rate: r.rate ?? (r.schedule||[]).find(s=>Number(s?.rate)>0)?.rate ?? 0,
    timeSlot: r.time_slot ?? (r.schedule||[]).find(s=>s?.timeSlot)?.timeSlot ?? "",
    volumeDiscount: r.volume_discount ?? 0,
    agencyCommission: r.agency_commission ?? 0,
    schedule: r.schedule||[], extraScheduleRows: r.extra_schedule_rows||[], docs: r.docs||[], workspace_id: r.workspace_id,
  };
  const rows=getRoScheduleRows(ro);
  return {...ro,schedule:rows[0]?.schedule||[],extraScheduleRows:rows.slice(1)};
};
const fromRo = ro => {
  const rows=getRoScheduleRows(ro);
  const primary=rows[0]||normalizeRoScheduleRow({schedule:[]},ro,"primary");
  return {
    id: ro.id,
    mpo_id: ro.mpoId||null, client: ro.client, vendor: ro.vendor,
    campaign: ro.campaign, channel: ro.channel||"TV",
    programme: primary.programme||ro.programme||"", material_title: primary.materialTitle||ro.materialTitle||"", material_duration: normalizeRoMaterialDuration(primary.materialDuration||ro.materialDuration)||"",
    campaign_month: ro.campaignMonth || (ro.start ? String(ro.start).slice(0,7) : null),
    start_date: ro.start, end_date: ro.end,
    status: ro.status||"draft", currency: ro.currency||"NGN",
    rate: readRoNumber(primary.rate,readRoNumber(ro.rate,0)),
    time_slot: primary.timeSlot || ro.timeSlot || "",
    volume_discount: Number(ro.volumeDiscount)||0,
    agency_commission: Number(ro.agencyCommission)||0,
    schedule: primary.schedule||[], extra_schedule_rows: rows.slice(1), docs: ro.docs||[],
  };
};

function stableRoJson(value:any):string{
  if(Array.isArray(value)) return `[${value.map(stableRoJson).join(",")}]`;
  if(value&&typeof value==="object"){
    return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${stableRoJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function getRoScheduleRepairPatch(dbRow:any, ro:any){
  const fixed=fromRo(ro);
  const patch:any={};
  if(stableRoJson(dbRow.schedule||[])!==stableRoJson(fixed.schedule||[])) patch.schedule=fixed.schedule||[];
  if(stableRoJson(dbRow.extra_schedule_rows||[])!==stableRoJson(fixed.extra_schedule_rows||[])) patch.extra_schedule_rows=fixed.extra_schedule_rows||[];
  return Object.keys(patch).length?patch:null;
}

// ── Shallow-changed helper ────────────────────────────────────────────────────
// Compares primitive fields with ===; only serialises nested arrays/objects.
// Much faster than full JSON.stringify(a) !== JSON.stringify(b) on large arrays.
function shallowChanged(a: any, b: any): boolean {
  if (a === b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return true;
  for (const k of aKeys) {
    const av = a[k], bv = b[k];
    if (Array.isArray(av) || (av !== null && typeof av === "object")) {
      if (JSON.stringify(av) !== JSON.stringify(bv)) return true;
    } else if (av !== bv) {
      return true;
    }
  }
  return false;
}

// ── makeDirectSetter ──────────────────────────────────────────────────────────
// Returns a setter (accepts value or prev=>next) that diffs against the ref's
// current snapshot and dispatches the minimal Supabase mutations.
// Using a ref instead of a state-setter means UI state lives in useSupabaseTable
// (single source of truth) — no redundant local useState mirrors.
function makeDirectSetter(dataRef: { current: any[] }, insertFn, updateFn, removeFn, fromRow, workspaceId) {
  return function(updater) {
    const prev = dataRef.current;
    const next = typeof updater === "function" ? updater(prev) : updater;
    const prevMap = new Map(prev.map(x => [x.id, x]));
    const nextIds = new Set(next.map(x => x.id));
    next.forEach(item => {
      const old = prevMap.get(item.id);
      if (!old) {
        const row = fromRow(item);
        if (workspaceId) row.workspace_id = workspaceId;
        insertFn(row).catch(e => console.error("Supabase insert failed", e));
      } else if (shallowChanged(old, item)) {
        updateFn(item.id, fromRow(item)).catch(e => console.error("Supabase update failed", e));
      }
    });
    prev.forEach(item => {
      if (!nextIds.has(item.id)) {
        removeFn(item.id).catch(e => console.error("Supabase remove failed", e));
      }
    });
  };
}

function App(){
  // ── Auth ────────────────────────────────────────────────────────────────────
  const { session, profile, loading: authLoading, needsPassword, signOut } = useAuth();
  const workspaceId = profile?.workspace_id ?? null;
  const currentUser = profile ? {
    ...profile,
    email: profile.email || session?.user?.email || "",
    permissions: profile.permissions || [],
  } : null;

  // ── Supabase tables ─────────────────────────────────────────────────────────
  const roRepairDoneRef = useRef(false);
  const mposTable       = useSupabaseTable("mpos",            workspaceId);
  const clientsTable    = useSupabaseTable("clients",         workspaceId);
  const invoicesTable   = useSupabaseTable("invoices",        workspaceId);
  const payablesTable   = useSupabaseTable("payables",        workspaceId);
  const budgetsTable    = useSupabaseTable("budgets",         workspaceId);
  const auditTable      = useSupabaseTable("audit_log",       workspaceId);
  const notifTable      = useSupabaseTable("notifications",   workspaceId);
  const rosTable        = useSupabaseTable("ros",             workspaceId);
  const revTargetsTable = useSupabaseTable("revenue_targets", workspaceId);
  const contactsTable   = useSupabaseTable("contacts",        workspaceId, { orderBy: { column: "name", ascending: true } });
  const dealsTable      = useSupabaseTable("deals",           workspaceId);
  const activitiesTable = useSupabaseTable("activities",      workspaceId);
  // Won CRM deal waiting for its MPO: the next new MPO matching its client/campaign gets linked to it.
  const pendingDealLinkRef = useRef<any>(null);

  // ── Derived entity arrays (single source of truth: the table hook's data) ────
  // No redundant useState mirrors — useMemo transforms DB rows directly.
  const mpos        = useMemo(()=>(mposTable.data       ||[]).map(toMpo).filter(Boolean),    [mposTable.data]);
  const clients     = useMemo(()=>(clientsTable.data    ||[]).map(toClient).filter(Boolean),  [clientsTable.data]);
  const receivables = useMemo(()=>(invoicesTable.data   ||[]).map(toInvoice).filter(Boolean), [invoicesTable.data]);
  const payables    = useMemo(()=>(payablesTable.data   ||[]).map(toPayable).filter(Boolean), [payablesTable.data]);
  const budgets     = useMemo(()=>(budgetsTable.data    ||[]).map(toBudget).filter(Boolean),  [budgetsTable.data]);
  const auditLog    = useMemo(()=>(auditTable.data      ||[]).map(toAudit).filter(Boolean),   [auditTable.data]);
  const ros         = useMemo(()=>(rosTable.data        ||[]).map(toRo).filter(Boolean),      [rosTable.data]);
  // Notifications keep local state so read/unread is tracked client-side
  const [notifications, _setNotifications] = useState([]);
  useEffect(()=>{ if(notifTable.data) _setNotifications(notifTable.data); },[notifTable.data]);

  // ── Refs: always-current snapshot for use inside setters (no stale closure risk) ──
  const mposRef        = useRef<any[]>([]); mposRef.current        = mpos;
  const clientsRef     = useRef<any[]>([]); clientsRef.current     = clients;
  const receivablesRef = useRef<any[]>([]); receivablesRef.current = receivables;
  const payablesRef    = useRef<any[]>([]); payablesRef.current    = payables;
  const budgetsRef     = useRef<any[]>([]); budgetsRef.current     = budgets;
  const rosRef         = useRef<any[]>([]); rosRef.current         = ros;

  // RO schedule repair — runs once after initial load (ref guard prevents feedback loop)
  useEffect(()=>{
    if(!rosTable.data||roRepairDoneRef.current) return;
    roRepairDoneRef.current=true;
    rosTable.data.forEach(row=>{
      const ro=toRo(row);
      if(!ro) return;
      const patch=getRoScheduleRepairPatch(row,ro);
      if(patch) rosTable.update(row.id,patch).catch(e=>console.error("RO schedule repair failed",e));
    });
  },[rosTable.data]);

  // Link a newly created MPO back to the won deal that requested it (see openMpoFromDeal).
  useEffect(()=>{
    const pending=pendingDealLinkRef.current;
    if(!pending) return;
    if(Date.now()-pending.since>60*60*1000){ pendingDealLinkRef.current=null; return; }
    const norm=v=>String(v||"").trim().toLowerCase();
    const created=(mposTable.data||[]).find(r=>
      !String(r.id).startsWith("__temp__") && !pending.knownIds.has(r.id) &&
      ((r.client_id && r.client_id===pending.clientId) || norm(r.client)===norm(pending.client) || norm(r.campaign)===norm(pending.campaign)));
    if(!created) return;
    pendingDealLinkRef.current=null;
    dealsTable.update(pending.dealId,{mpo_id:created.id}).then(ok=>{
      if(ok) toast("MPO linked to the won deal","success");
    });
  },[mposTable.data]);

  // ── Entity setters — write directly to Supabase; UI updates via useMemo ──────
  const setMpos        = makeDirectSetter(mposRef,        mposTable.insert,     mposTable.update,     mposTable.remove,     fromMpo,     workspaceId);
  const setClients     = makeDirectSetter(clientsRef,     clientsTable.insert,  clientsTable.update,  clientsTable.remove,  fromClient,  workspaceId);
  const setReceivables = makeDirectSetter(receivablesRef, invoicesTable.insert, invoicesTable.update, invoicesTable.remove, fromInvoice, workspaceId);
  const setPayables    = makeDirectSetter(payablesRef,    payablesTable.insert, payablesTable.update, payablesTable.remove, fromPayable, workspaceId);
  const setBudgets     = makeDirectSetter(budgetsRef,     budgetsTable.insert,  budgetsTable.update,  budgetsTable.remove,  fromBudget,  workspaceId);
  const setRos         = makeDirectSetter(rosRef,         rosTable.insert,      rosTable.update,      rosTable.remove,      fromRo,      workspaceId);
  const setNotifications = (updater) => {
    _setNotifications(prev => typeof updater === "function" ? updater(prev) : updater);
  };

  // ── Other persisted state ───────────────────────────────────────────────────
  const [darkMode,  setDarkMode]  = useState(()=>{ try{ return JSON.parse(localStorage.getItem("mh_dark")||"false"); }catch{ return false; } });
  const [settings,  setSettings]  = useState(()=>{ try{ return JSON.parse(localStorage.getItem("mh_settings")||"null")||DEFAULT_SETTINGS; }catch{ return DEFAULT_SETTINGS; } });
  const [comments,  setComments]  = useState({});

  // Keep the module-level decimal-places formatter in sync *before* children render
  // this pass (a useEffect would only apply on the render after next, leaving stale
  // decimals visible until some unrelated re-render happened to fire).
  APP_DECIMALS=Math.max(0,Math.min(4,Number(settings?.decimalPlaces??2)));

  // Persist dark mode and settings locally
  useEffect(()=>{ localStorage.setItem("mh_dark",JSON.stringify(darkMode)); },[darkMode]);
  useEffect(()=>{ localStorage.setItem("mh_settings",JSON.stringify(settings)); },[settings]);

  // Load comments from Supabase (keyed by entity_id)
  useEffect(()=>{
    if(!workspaceId) return;
    supabase.from("comments").select("*").eq("workspace_id",workspaceId).order("created_at",{ascending:true})
      .then(({data})=>{
        if(!data) return;
        const grouped={};
        data.forEach(row=>{
          const c={id:row.id,userId:row.user_id,userName:row.user_name,userColor:row.user_color,initials:row.user_initials,text:row.text,ts:row.created_at};
          if(!grouped[row.entity_id]) grouped[row.entity_id]=[];
          grouped[row.entity_id].push(c);
        });
        setComments(grouped);
      });
  },[workspaceId]);

  // ── UI state ────────────────────────────────────────────────────────────────
  const [wizardOpen,setWizardOpen]=useState(false);
  const [page,setPage]=useState("dashboard");
  const [scheduleFocus,setScheduleFocus]=useState<any>(null);
  const [crmFocus,setCrmFocus]=useState<any>(null);
  const [sOpen,setSOpen]=useState(false);
  const [notifOpen,setNotifOpen]=useState(false);
  const [searchOpen,setSearchOpen]=useState(false);
  const [agencyOpen,setAgencyOpen]=useState(false);
  const [profileOpen,setProfileOpen]=useState(false);
  const [workspace,setWorkspace]=useState(WORKSPACES[0]);
  const {ts,show:toast}=useToast();
  const { installPrompt, isInstalled, isOffline, install } = usePWA();
  const [pwaBannerDismissed,setPwaBannerDismissed]=useState(false);

  // Fetch real workspace from Supabase and seed settings from it
  const [wsSettingsSeeded,setWsSettingsSeeded]=useState(false);
  useEffect(()=>{
    if(!workspaceId) return;
    supabase.from("workspaces").select("*").eq("id",workspaceId).single()
      .then(({data})=>{
        if(!data) { setWsSettingsSeeded(true); return; }
        const abbr = data.name.split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase();
        setWorkspace({
          id:   data.id,
          name: data.name,
          color: data.brand_color || "#534AB7",
          abbr,
          plan: data.plan || "free",
        });
        if(data.settings && Object.keys(data.settings).length > 0){
          // For admin/manager: preserve localStorage revTargets when DB has none
          // (handles the case where settings were set locally before sync was added).
          // For viewers: DB is the only source of truth.
          const localS = (():any=>{ try{ return JSON.parse(localStorage.getItem("mh_settings")||"null")||{}; }catch{ return {}; } })();
          const isPrivileged = profile?.role==="admin"||profile?.role==="manager";
          const revTargets = Object.keys(data.settings.revTargets||{}).length>0
            ? data.settings.revTargets
            : (isPrivileged ? (localS.revTargets||{}) : {});
          setSettings(s=>({...DEFAULT_SETTINGS,...(isPrivileged?localS:{}),...data.settings,revTargets}));
        }
        setWsSettingsSeeded(true);
      });
  },[workspaceId]);

  // Sync settings to Supabase — admin/manager ONLY.
  // Viewers must never write settings or they will overwrite shared revTargets with empty data.
  useEffect(()=>{
    if(!workspaceId||!wsSettingsSeeded) return;
    if(currentUser?.role!=="admin"&&currentUser?.role!=="manager") return;
    const t=setTimeout(()=>{
      supabase.from("workspaces").update({settings}).eq("id",workspaceId);
    },1200);
    return()=>clearTimeout(t);
  },[settings,workspaceId,wsSettingsSeeded,currentUser?.role]);

  // One-time migration: push any revTargets from localStorage/settings into the new table.
  // Runs once when the table loads and the user is admin/manager.
  useEffect(()=>{
    if(!workspaceId||!wsSettingsSeeded) return;
    if(currentUser?.role!=="admin"&&currentUser?.role!=="manager") return;
    if(revTargetsTable.loading) return;
    if(revTargetsTable.data.length>0) return; // table already has data, skip
    const legacy:Record<string,number>=settings.revTargets||{};
    const legacyYear:number=settings.revYear||new Date().getFullYear();
    if(Object.keys(legacy).length===0) return;
    // Migrate each advertiser entry into the new table
    Object.entries(legacy).forEach(([advertiser,target])=>{
      revTargetsTable.insert({workspace_id:workspaceId,advertiser,target:Number(target),rev_year:legacyYear} as any);
    });
  },[workspaceId,wsSettingsSeeded,currentUser?.role,revTargetsTable.loading,revTargetsTable.data.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSaveRevTarget=async(advertiser:string,target:number,revYear:number)=>{
    const existing=(revTargetsTable.data as any[]).find((r:any)=>r.advertiser===advertiser&&r.rev_year===revYear);
    if(existing){
      await revTargetsTable.update(existing.id,{target} as any);
    } else {
      await revTargetsTable.insert({workspace_id:workspaceId,advertiser,target,rev_year:revYear} as any);
    }
  };
  const handleDeleteRevTarget=async(advertiser:string,revYear:number)=>{
    const existing=(revTargetsTable.data as any[]).find((r:any)=>r.advertiser===advertiser&&r.rev_year===revYear);
    if(existing) await revTargetsTable.remove(existing.id);
  };

  useEffect(()=>{ document.documentElement.setAttribute("data-theme",darkMode?"dark":"light"); },[darkMode]);

  useEffect(()=>{
    if(settings.brandColor){ document.documentElement.style.setProperty("--brand",settings.brandColor); document.documentElement.style.setProperty("--brand-dark",settings.brandColor+"cc"); }
  },[settings.brandColor]);

  useEffect(()=>{
    const h=e=>{if((e.metaKey||e.ctrlKey)&&e.key==="k"){e.preventDefault();setSearchOpen(o=>!o);}};
    document.addEventListener("keydown",h);return()=>document.removeEventListener("keydown",h);
  },[]);

  // ── Memoized derived state (computed before early returns so hooks stay stable) ──
  const lR = useMemo(()=>receivables.map(r=>({...r,status:computeStatus(r)})),[receivables]);
  const lP = useMemo(()=>payables.map(p=>({...p,status:computeStatus(p)})),[payables]);
  const alerts = useMemo(()=>[
    ...lR.filter(r=>r.status==="overdue").map(r=>({c:"#A32D2D",t:`Invoice ${r.id} overdue — ${r.client}`})),
    ...lP.filter(p=>p.status==="overdue").map(p=>({c:"#D85A30",t:`Payable ${p.id} overdue — ${p.vendor}`})),
    ...mpos.filter(m=>m.exec==="delayed").map(m=>({c:"#854F0B",t:`MPO ${m.id} delayed`})),
  ],[lR,lP,mpos]);
  // Merge stored permissions with role defaults so newly added permissions
  // apply automatically without needing a profile update in Supabase.
  const effectivePerms = useMemo(()=>currentUser
    ? [...new Set([...(currentUser.permissions||[]),...(ROLE_PERMISSIONS[currentUser.role]||[])])]
    : [],[currentUser]);
  const visibleNav = useMemo(()=>NAV.filter(n=>n.id==="settings"
    ? (effectivePerms.includes("settings")||effectivePerms.includes("audit")||effectivePerms.includes("users"))
    : effectivePerms.includes(n.id)
  ),[effectivePerms]);
  const sections = useMemo(()=>[...new Set(visibleNav.map(n=>n.section))],[visibleNav]);
  const addAudit = useCallback((action,entity,entityId,detail,tag)=>{
    if(!currentUser) return;
    const entry={user_id:currentUser.id,user_name:currentUser.name,user_color:currentUser.color,initials:currentUser.initials,action,entity,entity_id:entityId,detail,tag,ts:tsNow(),workspace_id:workspaceId};
    auditTable.insert(entry).catch(e=>console.error("audit insert failed",e));
  },[currentUser,workspaceId,auditTable.insert]);

  // Build and refresh notifications from live data (uses memoized lR/lP to avoid redundant status computation)
  useEffect(()=>{
    const fresh=buildNotifications(lR,lP,mpos);
    setNotifications(prev=>{
      const existingIds=new Set(prev.map(n=>n.id));
      const merged=[...prev];
      fresh.forEach(n=>{if(!existingIds.has(n.id))merged.unshift(n);});
      return merged.slice(0,50);
    });
  },[lR,lP,mpos]);

  // ── Auth gates ──────────────────────────────────────────────────────────────
  if(authLoading) return(
    <div style={{display:"flex",alignItems:"center",justifyContent:"center",height:"100vh",flexDirection:"column",gap:16,background:"var(--bg)"}}>
      <div style={{width:40,height:40,borderRadius:"50%",border:"3px solid var(--brand)",borderTopColor:"transparent",animation:"spin 0.8s linear infinite"}}/>
      <div style={{fontSize:13,color:"var(--text3)"}}>Loading MediaHub…</div>
    </div>
  );

  if(!session) return <AuthScreen onSuccess={()=>toast("Welcome back!","info")}/>;
  if(needsPassword) return <SetPasswordScreen/>;
  if(!currentUser) return(
    <div style={{display:"flex",alignItems:"center",justifyContent:"center",height:"100vh",flexDirection:"column",gap:16,background:"var(--bg)"}}>
      <div style={{width:32,height:32,borderRadius:"50%",border:"3px solid var(--brand)",borderTopColor:"transparent",animation:"spin 0.8s linear infinite"}}/>
      <div style={{fontSize:14,color:"var(--text2)",fontWeight:600}}>Loading your profile…</div>
      <div style={{fontSize:12,color:"var(--text3)",maxWidth:300,textAlign:"center"}}>This is taking longer than usual. The server may be slow.</div>
      <div style={{display:"flex",gap:8,marginTop:4}}>
        <button className="btn btn-sm btn-primary" onClick={()=>window.location.reload()}>Refresh</button>
        <button className="btn btn-sm btn-ghost" onClick={signOut}>Sign out</button>
      </div>
    </div>
  );
  if(currentUser.role==="client") return <ClientPortal user={currentUser} receivables={receivables} mpos={mpos} onLogout={signOut}/>;

  const unreadCount=notifications.filter(n=>!n.read).length;

  const readNotif=id=>setNotifications(p=>p.map(n=>n.id===id?{...n,read:true}:n));
  const readAllNotifs=()=>setNotifications(p=>p.map(n=>({...n,read:true})));

  const nav=id=>{setPage(id);setSOpen(false);};
  const openCrmTab=(tab:string)=>{setCrmFocus({tab,ts:Date.now()});setPage("crm");setSOpen(false);};
  const hasCrm=effectivePerms.includes("crm");
  const canEditCrm=currentUser.role==="admin"||currentUser.role==="manager";
  const clientById=new Map(clients.map(c=>[c.id,c]));
  const dCcyApp=settings.defaultCurrency||"NGN";
  const symApp=CURRENCIES[dCcyApp]?.symbol||"₦";
  const convertToDefault=(amount,ccy)=>convertAmt(Number(amount)||0,ccy||"NGN",dCcyApp);
  const crmDueCount=hasCrm?dueFollowUps((activitiesTable.data||[]).map(toActivity)).length:0;
  const completeCrmActivity=async(id)=>{
    const row=(activitiesTable.data||[]).find(r=>r.id===id);
    const ok=await activitiesTable.update(id,{done_at:new Date().toISOString()});
    if(!ok){toast("Could not update follow-up","error");return;}
    addAudit("updated","Activity",id,`Completed follow-up "${row?.subject||""}"`,"workflow");
    toast("Follow-up done");
  };
  const openMpoFromDeal=(deal:any,client:any)=>{
    const isAgency=client?.type==="Agency";
    const prefill={
      agency:isAgency?client.name:"",
      client:isAgency?(deal.brand||""):(deal.brand||client?.name||""),
      campaign:deal.title||"",
      currency:deal.currency||settings.defaultCurrency||"NGN",
      month:(deal.expectedClose||"").slice(0,7),
    };
    pendingDealLinkRef.current={dealId:deal.id,clientId:deal.clientId,client:prefill.client,campaign:prefill.campaign,since:Date.now(),knownIds:new Set((mposTable.data||[]).map(r=>r.id))};
    setScheduleFocus({type:"new-mpo",id:deal.id,prefill,ts:Date.now()});setPage("mpo");setSOpen(false);
  };
  const openCrmProfile=(clientId:string)=>{setCrmFocus({clientId,ts:Date.now()});setPage("crm");setSOpen(false);};
  const openScheduleItem=(type:string,id:string,action="view")=>{if(!id)return;setScheduleFocus({type,id,action,ts:Date.now()});setPage("mpo");setSOpen(false);};
  const logout=()=>{signOut();setPage("dashboard");};

  const addComment=(entityId, comment)=>{
    // Optimistic local update
    setComments(prev=>({...prev,[entityId]:[...(prev[entityId]||[]),comment]}));
    // Persist to Supabase
    supabase.from("comments").insert({
      workspace_id: workspaceId,
      entity_id: entityId,
      user_id: currentUser.id,
      user_name: currentUser.name,
      user_color: currentUser.color,
      user_initials: currentUser.initials,
      text: comment.text,
    }).catch(e=>console.error("comment insert failed",e));
    const mentions=[...comment.text.matchAll(/@(\w+)/g)].map(m=>m[1]);
    if(mentions.length) toast(`Notified: ${mentions.map(m=>"@"+m).join(", ")}`,"info");
  };

  const handleOnboardingComplete=({client,mpo,invoice})=>{
    setClients(p=>[...p,client]);
    setMpos(p=>[...p,mpo]);
    if(invoice) setReceivables(p=>[...p,{...invoice,status:computeStatus(invoice)}]);
    addAudit("onboarded","Client",client.id,`Onboarded ${client.name} with ${mpo.id}`,"create");
    toast(`${client.name} launched!`,"success");
    setTimeout(()=>setPage("clients"),1800);
  };

  return(
    <div className="app">
      {isOffline&&<div className="offline-bar">You're offline — MediaHub is running from cache</div>}

      {agencyOpen&&<AgencySwitcher current={workspace.id} onSwitch={ws=>{setWorkspace(ws);toast(`Switched to ${ws.name}`,"info");}} onClose={()=>setAgencyOpen(false)}/>}

      {installPrompt&&!isInstalled&&!pwaBannerDismissed&&(
        <div className="pwa-banner">
          <div className="pwa-banner-icon">📱</div>
          <div style={{flex:1}}>
            <div style={{fontWeight:600,marginBottom:2}}>Install MediaHub</div>
            <div style={{fontSize:11,opacity:.7}}>Add to home screen for offline access</div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={install}>Install</button>
          <button className="btn btn-sm btn-ghost" style={{color:"#aaa"}} onClick={()=>setPwaBannerDismissed(true)}>✕</button>
        </div>
      )}

      {wizardOpen&&<OnboardingWizard onClose={()=>setWizardOpen(false)} onComplete={handleOnboardingComplete} clients={clients} mpos={mpos} settings={settings} currentUser={currentUser}/>}

      {profileOpen&&<ProfileModal user={currentUser} onClose={()=>setProfileOpen(false)} toast={toast}/>}

      {searchOpen&&<GlobalSearch mpos={mpos} clients={clients} receivables={receivables} payables={payables} onNavigate={nav} onClose={()=>setSearchOpen(false)}/>}
      <div className={`sidebar-overlay ${sOpen?"open":""}`} onClick={()=>setSOpen(false)} style={{display:sOpen?"block":"none"}}/>

      <aside className={`sidebar ${sOpen?"open":""}`} aria-label="Navigation">
        <div className="sidebar-logo">
          <div className="logo-mark" style={{background:"#3B6D11"}}>MH</div>
          <div className="logo-text">MediaHub</div>
        </div>
        <nav className="sidebar-nav">
          {sections.map(sec=>(
            <div key={sec}>
              <div className="nav-section">{SECTIONS[sec]}</div>
              {visibleNav.filter(n=>n.section===sec).map(item=>(
                <button key={item.id} className={`nav-item ${page===item.id?"active":""}`} onClick={()=>nav(item.id)} aria-current={page===item.id?"page":undefined}>
                  <span className="nav-icon" style={{fontSize:15,filter:page===item.id?"none":"saturate(0.85)"}}>{item.icon}</span>{item.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button onClick={()=>setProfileOpen(true)} style={{display:"flex",alignItems:"center",gap:8,marginBottom:10,background:"none",border:"none",cursor:"pointer",padding:"4px 6px",borderRadius:8,width:"100%",textAlign:"left",transition:"background .15s"}}
            onMouseEnter={e=>(e.currentTarget.style.background="var(--bg3)")} onMouseLeave={e=>(e.currentTarget.style.background="none")}
            title="Edit profile">
            <div style={{width:28,height:28,borderRadius:"50%",background:currentUser.color,display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontWeight:700,fontSize:11,flexShrink:0}}>{currentUser.initials}</div>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontWeight:500,fontSize:12,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{currentUser.name.split(" ")[0]}</div>
              <div style={{fontSize:10,color:"var(--text3)",textTransform:"capitalize"}}>{currentUser.role}</div>
            </div>
            <span className="profile-edit-icon">✎</span>
          </button>
          <div className="dark-toggle" style={{marginBottom:8,width:"100%",justifyContent:"space-between"}} onClick={()=>setDarkMode(d=>!d)}>
            <span>{darkMode?"☀️ Light mode":"🌙 Dark mode"}</span>
            <div style={{width:32,height:18,borderRadius:99,background:darkMode?"var(--brand)":"#ddd",position:"relative",transition:"background .2s",flexShrink:0}}><div style={{position:"absolute",top:2,left:darkMode?14:2,width:14,height:14,background:"#fff",borderRadius:"50%",transition:"left .2s",boxShadow:"0 1px 3px rgba(0,0,0,.2)"}}/></div>
          </div>
          <div style={{display:"flex",gap:6}}>
            <button className="btn btn-ghost btn-sm" style={{fontSize:11,color:"var(--text3)",flex:1,justifyContent:"center"}} onClick={logout}>Sign out</button>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:5,fontSize:10,color:"var(--text3)",marginTop:8}}><span style={{width:6,height:6,borderRadius:"50%",background:"#3B6D11",display:"inline-block"}}/>Synced to Supabase</div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button className="hamburger" onClick={()=>setSOpen(o=>!o)}>☰</button>
            <span className="topbar-title">{PTITLES[page]}</span>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:8,position:"relative"}}>
            {(currentUser.role==="admin"||currentUser.role==="manager")&&(
              <button className="btn btn-sm btn-primary" onClick={()=>setWizardOpen(true)} title="Onboard new client" style={{gap:5}}>
                <span>+</span><span style={{display:"none"}}>Onboard</span>
              </button>
            )}
            <button className="ws-pill" onClick={()=>setAgencyOpen(true)} title="Switch workspace">
              <div className="ws-dot" style={{background:workspace.color}}/>
              <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{workspace.name}</span>
              <span style={{fontSize:10,flexShrink:0}}>⇅</span>
            </button>
            <button className="btn btn-sm btn-ghost" onClick={()=>setSearchOpen(true)} title="Search ⌘K">⌕</button>
            <button className="btn btn-sm btn-ghost" onClick={()=>setDarkMode(d=>!d)} title="Dark mode">{darkMode?"☀️":"🌙"}</button>
            <div style={{position:"relative"}}>
              <button className="btn btn-sm" onClick={()=>setNotifOpen(o=>!o)}>
                🔔
                {(unreadCount>0||alerts.length>0)&&<span style={{position:"absolute",top:-4,right:-4,width:16,height:16,background:"#534AB7",borderRadius:"50%",display:"flex",alignItems:"center",justifyContent:"center",fontSize:9,color:"#fff",fontWeight:700}}>{unreadCount+alerts.length}</span>}
              </button>
              {notifOpen&&<NotificationPanel notifications={notifications} onRead={readNotif} onReadAll={readAllNotifs} onClose={()=>setNotifOpen(false)}/>}
            </div>
          </div>
        </header>

        <div className="content">
          {page==="dashboard"&&currentUser.role!=="viewer"&&(
            <AIPanel mpos={mpos} receivables={receivables} payables={payables} clients={clients} toast={toast} currency={settings.defaultCurrency||"NGN"}/>
          )}
          {page==="dashboard" &&<Dashboard mpos={mpos} ros={ros} clients={clients} receivables={lR} payables={lP} setPage={setPage} currency={settings.defaultCurrency||"NGN"} settings={settings} toast={toast} onOnboard={()=>setWizardOpen(true)} budgets={budgets} payables2={payables} crmPanel={hasCrm&&<CrmDashboardCard dealRows={dealsTable.data} activityRows={activitiesTable.data} clientById={clientById} convert={convertToDefault} fmtMoney={n=>fmtK(n,symApp)} onOpenCrm={()=>openCrmTab("pipeline")}/>}/>}
          {page==="mpo"       &&<MPOPage mpos={mpos} setMpos={setMpos} ros={ros} setRos={setRos} clients={clients} toast={toast} user={currentUser} addAudit={addAudit} settings={settings} comments={comments} onAddComment={addComment} focusItem={scheduleFocus} onFocusConsumed={()=>setScheduleFocus(null)}/>}
          {page==="clients"   &&<ClientsPage clients={clients} setClients={setClients} toast={toast} user={currentUser} addAudit={addAudit} onOnboard={()=>setWizardOpen(true)} onOpenProfile={openCrmProfile}/>}
          {page==="crm"       &&<CRMPage clients={clients} contacts={contactsTable.data} contactsLoading={contactsTable.loading} contactsApi={contactsTable} deals={dealsTable.data} dealsApi={dealsTable} activities={activitiesTable.data} activitiesApi={activitiesTable} linkRows={{mpos:mposTable.data,ros:rosTable.data,invoices:invoicesTable.data}} linkApis={{mpos:mposTable,ros:rosTable,invoices:invoicesTable}} defaultCurrency={settings.defaultCurrency||"NGN"} onCreateMpo={openMpoFromDeal} onViewMpo={id=>openScheduleItem("mpo",id,"view")} mpos={mpos} receivables={lR} user={{...currentUser,permissions:effectivePerms}} toast={toast} addAudit={addAudit} focus={crmFocus} onFocusConsumed={()=>setCrmFocus(null)}/>}
          {page==="calendar"  &&<CalendarPage mpos={mpos} ros={ros} settings={settings}/>}
          {page==="finance"   &&<FinancePage receivables={receivables} setReceivables={setReceivables} payables={payables} setPayables={setPayables} mpos={mpos} clients={clients} toast={toast} user={currentUser} addAudit={addAudit} settings={settings} comments={comments} onAddComment={addComment}/>}
          {page==="budgets"         &&<BudgetsPage budgets={budgets} setBudgets={setBudgets} mpos={mpos} payables={payables} toast={toast} user={currentUser} addAudit={addAudit}/>}
          {page==="revenue-target"  &&<RevenueTargetPage mpos={mpos} ros={ros} settings={settings} setSettings={setSettings} user={currentUser} revTargetsData={revTargetsTable.data as any[]} onSaveTarget={handleSaveRevTarget} onDeleteTarget={handleDeleteRevTarget} renderPipeline={hasCrm?({year,target,booked,fm})=><PipelineOutlook dealRows={dealsTable.data} year={year} target={target} booked={booked} convert={convertToDefault} fmtMoney={fm}/>:undefined}/>}
          {page==="reports"         &&<ReportsPage mpos={mpos} receivables={receivables} payables={payables} ros={ros} clients={clients} settings={settings} setSettings={setSettings} onOpenScheduleItem={openScheduleItem} workspaceId={workspaceId} onRefreshMpos={mposTable.refresh} toast={toast}/>}
          {page==="reminders" &&<RemindersPage receivables={receivables} payables={payables} mpos={mpos} user={currentUser} toast={toast} crmCount={crmDueCount} crmPanel={hasCrm&&<CrmFollowUps activityRows={activitiesTable.data} clientById={clientById} canEdit={canEditCrm} onOpen={openCrmProfile} onDone={completeCrmActivity}/>}/>}
          {page==="settings"  &&<SettingsPage settings={settings} setSettings={setSettings} user={currentUser} toast={toast} auditLog={auditLog}/>}
        </div>
      </div>

      <nav className="bottom-nav">
        {MOBILE_NAV.map(item=>(
          <button key={item.id} className={`bn-item ${page===item.id?"active":""}`} onClick={()=>nav(item.id)}>
            <span className="bn-icon">{item.icon}</span><span className="bn-label">{item.label}</span>
          </button>
        ))}
        <button className="bn-item" onClick={()=>setSearchOpen(true)}>
          <span className="bn-icon">⌕</span><span className="bn-label">Search</span>
        </button>
      </nav>
      <Toasts ts={ts}/>
    </div>
  );
}


export default App
