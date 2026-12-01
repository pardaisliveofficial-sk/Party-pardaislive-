import { useEffect, useRef, useState } from 'react';
import type { IAgoraRTCClient, IRemoteVideoTrack } from 'agora-rtc-sdk-ng';
import { createLiveAgoraClient, safeLeaveAgoraClient } from './lib/agoraClient';
import { api } from './lib/apiClient';
import { auth } from './firebase';
import { useScreenWakeLock } from './lib/wakeLock';
import { Users, X, Share2, Send, Gift, Trophy, Clock, Heart, VideoOff, Reply, Pencil, Trash2 } from 'lucide-react';

type LiveItem={id:string;hostName?:string;title?:string;ownerUid?:string;host?:any;};
type Props={live:LiveItem;onClose:()=>void;notify:(message:string)=>void};
export default function LiveViewerConnected({live,onClose,notify}:Props){
 useScreenWakeLock(true);
 const videoRef=useRef<HTMLDivElement>(null);const clientRef=useRef<IAgoraRTCClient|null>(null);
 const [status,setStatus]=useState('Connecting to live…');const [errorText,setErrorText]=useState('');
 const [viewers,setViewers]=useState(0);const [host,setHost]=useState<any>(live.host||{});
 const [comments,setComments]=useState<any[]>([]);const [comment,setComment]=useState('');
 const [following,setFollowing]=useState(false);const [giftOpen,setGiftOpen]=useState(false);const [elapsed,setElapsed]=useState(0);const [cameraOn,setCameraOn]=useState(true);
 const [heartCount,setHeartCount]=useState(0);const [hearts,setHearts]=useState<number[]>([]);
 const [streamEnded,setStreamEnded]=useState(false);const [entry,setEntry]=useState<any>(null);
 const [replyTo,setReplyTo]=useState<any>(null);const [editing,setEditing]=useState<any>(null);
 const exitTimer=useRef<number|undefined>(undefined);const started=useRef(Date.now());const onCloseRef=useRef(onClose);onCloseRef.current=onClose;const firebaseToken=()=>auth.currentUser?.getIdToken();
 useEffect(()=>{const t=window.setInterval(()=>setElapsed(Math.floor((Date.now()-started.current)/1000)),1000);return()=>window.clearInterval(t);},[]);
 useEffect(()=>{let cancelled=false;async function join(){let client:IAgoraRTCClient|null=null;try{
  const user=auth.currentUser;if(!user)throw new Error('Please sign in to watch this live.');
  const token=await user.getIdToken();const response=await api.post('/api/live/join',{firebaseToken:token,liveId:live.id});const data=response.data;
  if(cancelled)return;setHost(data.host||{});setViewers(data.viewers||0);setFollowing(Boolean(data.following));setHeartCount(Number(data.heartCount||0));
  if(data.startedAt){const startedAt=Date.parse(data.startedAt);if(Number.isFinite(startedAt))started.current=startedAt;}
  client=createLiveAgoraClient();clientRef.current=client;
  client.on('user-published',async(remote,media)=>{if(cancelled||!client)return;try{await client.subscribe(remote,media);if(media==='video'&&remote.videoTrack&&videoRef.current)(remote.videoTrack as IRemoteVideoTrack).play(videoRef.current);if(media==='audio')remote.audioTrack?.play();}catch{/* ignore transient subscribe errors */}});
  client.on('user-joined',()=>setViewers(v=>v+1));client.on('user-left',()=>setViewers(v=>Math.max(0,v-1)));
  await client.setClientRole('audience');
  if(cancelled){clientRef.current=null;await safeLeaveAgoraClient(client);return;}
  await client.join(data.appId,data.channel,data.token,data.uid);
  if(cancelled){clientRef.current=null;await safeLeaveAgoraClient(client);return;}
  setStatus('Watching live');
 }catch(e){const m=e instanceof Error?e.message:'Could not join this live.';if(!cancelled){setErrorText(m);setStatus('Connection failed');notify(m);}}}
 void join();return()=>{cancelled=true;if(exitTimer.current)window.clearTimeout(exitTimer.current);const activeClient=clientRef.current;clientRef.current=null;void safeLeaveAgoraClient(activeClient);};
 },[live.id,notify]);
 useEffect(()=>{let alive=true;let exitStarted=false;let lastEntry='';const load=()=>api.get('/api/live/comments/'+live.id).then(r=>{if(alive)setComments(r.data?.comments||[]);}).catch(()=>{});const checkStatus=()=>api.get('/api/live/status/'+live.id).then(r=>{if(!alive)return;setCameraOn(r.data.cameraOn!==false);setViewers(Number(r.data.viewers||0));setHeartCount(Number(r.data.heartCount||0));if(r.data.startedAt){const start=Date.parse(r.data.startedAt);if(Number.isFinite(start))started.current=start;}if(r.data.latestEntry&&r.data.latestEntry.id!==lastEntry){lastEntry=r.data.latestEntry.id;setEntry(r.data.latestEntry);window.setTimeout(()=>setEntry(null),4200);}if(r.data.status!=='live'&&!exitStarted){exitStarted=true;setStreamEnded(true);setStatus('This live has ended');notify('This live has ended. You will leave in 3 seconds.');exitTimer.current=window.setTimeout(()=>onCloseRef.current(),3000);}}).catch(()=>{});void load();void checkStatus();const t=window.setInterval(()=>{void load();void checkStatus();},1800);return()=>{alive=false;window.clearInterval(t);};},[live.id,notify]);
 const sendComment=async(e:React.FormEvent)=>{e.preventDefault();if(!comment.trim()||streamEnded)return;try{const token=await firebaseToken();if(editing)await api.post('/api/live/comment/update',{firebaseToken:token,liveId:live.id,commentId:editing.id,text:comment.trim()});else await api.post('/api/live/comment',{firebaseToken:token,liveId:live.id,text:comment.trim(),replyTo:replyTo?{id:replyTo.id,name:replyTo.name,text:replyTo.text}:null});setComment('');setEditing(null);setReplyTo(null);const r=await api.get('/api/live/comments/'+live.id);setComments(r.data.comments||[]);}catch(e){notify(e instanceof Error?e.message:'Comment failed.');}};
 const deleteComment=async(c:any)=>{try{const token=await firebaseToken();await api.post('/api/live/comment/delete',{firebaseToken:token,liveId:live.id,commentId:c.id});setComments(v=>v.filter(x=>x.id!==c.id));}catch(e){notify(e instanceof Error?e.message:'Could not delete comment.');}};
 const toggleFollow=async()=>{try{const token=await firebaseToken();const r=await api.post('/api/live/follow',{firebaseToken:token,ownerUid:host.uid||live.ownerUid});setFollowing(Boolean(r.data.following));}catch(e){notify(e instanceof Error?e.message:'Follow failed.');}};
 const sendGift=async(name:string)=>{try{const token=await firebaseToken();await api.post('/api/live/gift',{firebaseToken:token,liveId:live.id,giftName:name});setGiftOpen(false);notify(name+' sent to host!');}catch(e){notify(e instanceof Error?e.message:'Gift could not be sent.');}};
 const sendHeart=async()=>{if(streamEnded)return;setHearts(v=>[...v,Date.now()+Math.random()]);try{const token=await firebaseToken();const r=await api.post('/api/live/heart',{firebaseToken:token,liveId:live.id});setHeartCount(Number(r.data.heartCount||0));}catch(e){notify(e instanceof Error?e.message:'Could not send heart.');}};
 const handleDoubleTap=(e:React.MouseEvent<HTMLElement>)=>{if(!(e.target as HTMLElement).closest('button,input,form,a'))void sendHeart();};
 const share=async()=>{const url=window.location.href;if(navigator.share){try{await navigator.share({title:host.displayName||'Pardais Party Live',url});}catch{}}else{await navigator.clipboard?.writeText(url);notify('Live link copied.');}};
 const time=String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0');
 return <section className='live-experience solo-experience solo-viewer-broadcast pp-live-active' onDoubleClick={handleDoubleTap}>
  <div className='solo-camera-backdrop pp-live-video' ref={videoRef}>{!cameraOn&&<div className='pp-camera-off'><img src={host.photoURL||'/resources/pardais-party-app-icon.png'} alt='Host'/><span><VideoOff/> Camera Off</span></div>}<div className='solo-camera-shade'/></div>
  {hearts.map(id=><span key={id} className='pp-floating-heart' onAnimationEnd={()=>setHearts(v=>v.filter(x=>x!==id))}>♥</span>)}
  {entry&&<div className={'party-entry-banner '+(Number(entry.level||1)>10?'premium':'normal')}><span>👋</span><div><b>{entry.name}</b><small>joined the live · LV.{entry.level||1}</small></div><i>JOINED</i></div>}
  <header className='experience-top solo-host-top'><div className='solo-host-identity pp-live-host'><img src={host.photoURL||'/resources/pardais-party-app-icon.png'} alt=''/><div><b>{host.displayName||host.username||live.hostName||'Host'} <i>VIP {host.vipLabel||host.vipLevel||'—'}</i></b><small>ID: {host.publicId||host.username||'—'} · Lv.{host.level||1}</small></div><button className='pp-follow' onClick={()=>void toggleFollow()}><Heart fill={following?'currentColor':'none'}/>{following?'Following':'+'}</button></div><button className='solo-exit-button' onClick={onClose}><X/></button></header>
  <div className='solo-live-meta'><span className='live-pill-red'>● LIVE</span><span className='live-hd'><Clock/> {time}</span><span className='live-viewers'><Users/> {viewers}</span><span className='pp-heart-total'><Heart fill='currentColor'/> {heartCount.toLocaleString()}</span><button className='solo-rank-button'><Trophy/> Ranking</button><button onClick={()=>void share()} aria-label='Share'><Share2/></button></div>
  <div className='solo-live-title-chip'><b>{live.title||'Pardais Party Live'}</b></div>
  <div className='pp-live-comments'>{comments.slice(-7).map(c=><p key={c.id}><b>{c.name}</b> {c.replyTo&&<em className='pp-comment-reply-tag'>↳ @{c.replyTo.name} </em>}{c.text}<span className='pp-comment-actions'><button onClick={()=>{setReplyTo(c);setEditing(null);}}><Reply/></button>{c.uid===auth.currentUser?.uid&&<><button onClick={()=>{setEditing(c);setComment(c.text);setReplyTo(null);}}><Pencil/></button><button onClick={()=>void deleteComment(c)}><Trash2/></button></>}</span></p>)}</div>
  {giftOpen&&<div className='pp-live-gifts'><b>Send a Gift · 60% Host / 40% App</b><div className='pp-live-gifts-grid'>{[{name:'Rose',coins:100},{name:'Heart',coins:250},{name:'Butterfly',coins:500},{name:'Diamond',coins:1000},{name:'Crown',coins:5000}].map(g=><button key={g.name} onClick={()=>void sendGift(g.name)}><Gift/><span>{g.name}</span><small>{g.coins.toLocaleString()} Coins</small></button>)}</div></div>}
  {errorText&&<div className='solo-host-chat-locked'>{errorText}</div>}
  {streamEnded&&<div className='pp-stream-ended'><b>This live is off</b><span>Stream ended. Leaving in 3 seconds…</span></div>}
  <div className='solo-viewer-control-panel'><form className='pp-live-composer' onSubmit={sendComment}><input disabled={streamEnded} value={comment} onChange={e=>setComment(e.target.value)} placeholder={editing?'Edit your comment…':replyTo?'Reply to '+replyTo.name+'…':'Write a comment…'}/><button disabled={!comment.trim()||streamEnded}><Send/></button></form><div className='pp-viewer-actions'><button onClick={()=>setGiftOpen(v=>!v)} disabled={streamEnded}><Gift/> Gifts</button><button onClick={()=>void share()}><Share2/> Share</button><button onClick={onClose}><X/> Exit</button></div><small className='experience-disclaimer'>{status} · Double-tap anywhere to send hearts</small></div>
 </section>;
}
