import {faCubes,faHighlighter,faEye} from './vendor.js'
import {faScissors,faPaste,faBold,faItalic,faUnderline,faStrikethrough} from './vendor.js'
import {v26 as faThumbtack,v27 as faAnglesLeft,v28 as faBars,v29 as faPlus,v30 as faXmark,v31 as faFileLines,v32 as faFolder,v33 as faFolderOpen,v34 as faChevronRight,v35 as faChevronDown,v36 as faEllipsis,v37 as faGripVertical,v38 as faMagnifyingGlass,v39 as faMoon,v40 as faFloppyDisk,v41 as faArrowRightToBracket,v42 as faArrowRightFromBracket,v43 as faCopy,v44 as faLink,v45 as faSliders,v46 as faCircleInfo,v47 as faPowerOff,v48 as faArrowRotateLeft,v49 as faArrowRotateRight,v50 as faClock,v51 as faFaceSmile,v52 as faPerson,v53 as faPaw,v54 as faUtensils,v55 as faPlane,v56 as faFutbol,v57 as faLightbulb,v58 as faHashtag,v59 as faFlag,v60 as faFileImport,v61 as faFileExport,v62 as faGlobe,v63 as faUpload,v64 as faArrowLeft,v65 as faArrowRight,v66 as faFont,v67 as faList,v68 as faListOl,v69 as faSquareCheck,v70 as faQuoteLeft,v71 as faMinus,v72 as faCode,v73 as faTable,v74 as faImage,v75 as faHeading,v76 as faArrowUp,v77 as faArrowDown,v78 as faTrash,v79 as faPen,v80 as faCheck} from './vendor.js'
const icons={cubes:faCubes,highlight:faHighlighter,preview:faEye,cut:faScissors,paste:faPaste,bold:faBold,italic:faItalic,underline:faUnderline,strike:faStrikethrough,pin:faThumbtack,collapse:faAnglesLeft,bars:faBars,plus:faPlus,close:faXmark,file:faFileLines,folder:faFolder,folderOpen:faFolderOpen,right:faChevronRight,down:faChevronDown,more:faEllipsis,grip:faGripVertical,search:faMagnifyingGlass,theme:faMoon,save:faFloppyDisk,import:faFileImport,export:faFileExport,copy:faCopy,link:faLink,layout:faSliders,info:faCircleInfo,exit:faPowerOff,undo:faArrowRotateLeft,redo:faArrowRotateRight,clock:faClock,smile:faFaceSmile,person:faPerson,paw:faPaw,food:faUtensils,plane:faPlane,ball:faFutbol,bulb:faLightbulb,symbols:faHashtag,flag:faFlag,globe:faGlobe,upload:faUpload,back:faArrowLeft,next:faArrowRight,font:faFont,list:faList,ordered:faListOl,checklist:faSquareCheck,quote:faQuoteLeft,minus:faMinus,code:faCode,table:faTable,image:faImage,heading:faHeading,up:faArrowUp,arrowDown:faArrowDown,trash:faTrash,edit:faPen,check:faCheck,enter:faArrowRightToBracket,leave:faArrowRightFromBracket}
export function icon(name){
  if(name==='private'){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('class','fa-icon private-icon');svg.setAttribute('aria-hidden','true')
    svg.setAttribute('viewBox','0 0 24 24')
    const path=document.createElementNS(svg.namespaceURI,'path')
    path.setAttribute('d','M3 3l18 18M9.5 5.4Q16.8 3.4 22 12q-1.3 2.4-3.4 4.1M6 6.8Q3.4 8.8 2 12q6 9.5 14.4 5.9M9.5 9.5a3.54 3.54 0 0 0 5 5M13.6 8.9q1 .45 1.5 1.5')
    path.setAttribute('fill','none');path.setAttribute('stroke','currentColor')
    path.setAttribute('stroke-width','2');path.setAttribute('stroke-linecap','round')
    svg.append(path)
    return svg
  }
  const definition=icons[name]||icons.file,[width,height,,,paths]=definition.icon
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.setAttribute('class','fa-icon');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false')
  for(const d of Array.isArray(paths)?paths:[paths]){const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',d);svg.append(path)}return svg
}
export function iconButton(element,name,label){element.replaceChildren(icon(name));if(label){element.setAttribute('aria-label',label);element.title=label}}
export function setupIcons(){for(const [id,name,label] of [['sidebar-toggle','bars','ページ一覧を切り替え'],['new-tab','plus','新しいタブ'],['page-menu','more','ページの設定と操作'],['drag-block','grip','ブロックの操作'],['add-block','plus','ブロックを追加']]){const target=document.getElementById(id);if(target)iconButton(target,name,label)}
  for(const [id,name,label] of [['settings','layout','設定'],['storage','folder','保存先']]){const target=document.getElementById(id);if(target)target.replaceChildren(icon(name),document.createTextNode(label))}}

// ネイティブtitleの待ち時間に依存せず、選択メニューは1秒で説明する。
export function setupFormatTooltips(){
  const labels={type:['font','ブロックの種類'],bold:['bold','太字'],italic:['italic','斜体'],underline:['underline','下線'],strike:['strike','取り消し線'],code:['code','インラインコード'],color:['font','文字色'],highlight:['highlight','ハイライト'],link:['link','リンク']}
  const tooltip=document.createElement('div');tooltip.className='format-tooltip';tooltip.setAttribute('role','tooltip');tooltip.id='format-tooltip';tooltip.hidden=true;document.body.append(tooltip)
  let timer
  const hide=()=>{clearTimeout(timer);tooltip.hidden=true;for(const b of document.querySelectorAll('#bubble button'))b.removeAttribute('aria-describedby')}
  for(const button of document.querySelectorAll('#bubble button')){
    const [name,label]=labels[button.dataset.format];iconButton(button,name,label);button.removeAttribute('title')
    const show=()=>{hide();timer=setTimeout(()=>{if(!button.isConnected||document.getElementById('bubble').hidden)return;const r=button.getBoundingClientRect();tooltip.textContent=label;tooltip.style.left=Math.max(8,Math.min(innerWidth-160,r.left))+'px';tooltip.style.top=(r.top>48?r.top-40:r.bottom+8)+'px';tooltip.hidden=false;button.setAttribute('aria-describedby',tooltip.id)},1000)}
    button.addEventListener('mouseenter',show);button.addEventListener('focus',show);button.addEventListener('mouseleave',hide);button.addEventListener('blur',hide);button.addEventListener('click',hide)
  }
  document.addEventListener('pointerdown',hide);document.getElementById('scroll').addEventListener('scroll',hide)
}
