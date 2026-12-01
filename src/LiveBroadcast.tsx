import { useEffect, useRef, useState } from 'react';
import AgoraRTC, { type IAgoraRTCClient, type ICameraVideoTrack, type IMicrophoneAudioTrack } from 'agora-rtc-sdk-ng';
import { createLiveAgoraClient, safeLeaveAgoraClient } from './lib/agoraClient';
import { Mic, MicOff, Video, VideoOff, X, Users, Camera, Share2, Send, Trophy, Heart } from 'lucide-react';
import { api } from './lib/apiClient';
import { auth } from './firebase';
import { useScreenWakeLock } from './lib/wakeLock';

type Props = { title: string; onClose: () => void; notify: (message: string) => void };
export default function LiveBroadcast({ title, onClose, notify }: Props) {
  useScreenWakeLock(true);
  const videoRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const tracksRef = useRef<(IMicrophoneAudioTrack | ICameraVideoTrack)[]>([]);
  const liveIdRef = useRef('');
  const [profile,setProfile]=useState<any>({});
  const [state,setState]=useState('Connecting…');
  const [micOn,setMicOn]=useState(true);
  const [cameraOn,setCameraOn]=useState(true);
  const [busy,setBusy]=useState(true);
  const [elapsed,setElapsed]=useState(0);
  const [viewers,setViewers]=useState(0);
  const [heartCount,setHeartCount]=useState(0);
  const [hearts,setHearts]=useState<number[]>([]);
  const [comments,setComments]=useState<any[]>([]);
  const [comment,setComment]=useState('');
  const [errorText,setErrorText]=useState('');
  const [cameras,setCameras]=useState<MediaDeviceInfo[]>([]);
  const [cameraIndex,setCameraIndex]=useState(0);
  const [ranking,setRanking]=useState(false);
  const startedRef=useRef(Date.now());
  useEffect(()=>{const t=window.setInterval(()=>setElapsed(Math.floor((Date.now()-startedRef.current)/1000)),1000);return()=>window.clearInterval(t);},[]);
  useEffect(()=>{
    let cancelled=false;
    async function start(){
      let client: IAgoraRTCClient | null = null;
      try{
        const user=auth.currentUser;if(!user)throw new Error('Please sign in again.');
        const firebaseToken=await user.getIdToken();
        const result=await api.post('/api/live/start',{firebaseToken,title});
        const data=result.data;if(cancelled)return;
        liveIdRef.current=data.liveId;setProfile(data.host||{});
        client=createLiveAgoraClient();clientRef.current=client;
        client.on('user-joined',()=>setViewers(v=>v+1));client.on('user-left',()=>setViewers(v=>Math.max(0,v-1)));
        await client.setClientRole('host');
        if(cancelled){clientRef.current=null;await safeLeaveAgoraClient(client);return;}
        await client.join(data.appId,data.channel,data.token,data.uid);
        if(cancelled){clientRef.current=null;await safeLeaveAgoraClient(client);return;}
        const tracks=await AgoraRTC.createMicrophoneAndCameraTracks();
        if(cancelled){tracks.forEach(t=>{t.stop();t.close();});clientRef.current=null;await safeLeaveAgoraClient(client);return;}
        tracksRef.current=tracks;if(videoRef.current)tracks[1].play(videoRef.current);await client.publish(tracks);
        setCameras(await AgoraRTC.getCameras());setState('You are live');setBusy(false);
      }catch(e){if(!cancelled){const m=e instanceof Error?e.message:'Live connection failed.';setErrorText(m);setState('Unable to start live');setBusy(false);notify(m);}}
    }
    void start();
    return()=>{cancelled=true;tracksRef.current.forEach(t=>{t.stop();t.close();});tracksRef.current=[];const activeClient=clientRef.current;clientRef.current=null;void safeLeaveAgoraClient(activeClient);};
  },[title]);
  useEffect(()=>{if(!liveIdRef.current)return;let alive=true;const load=()=>api.get('/api/live/comments/'+liveIdRef.current).then(r=>{if(alive)setComments(r.data?.comments||[]);}).catch(()=>{});void load();const t=window.setInterval(load,1800);return()=>{alive=false;window.clearInterval(t);};},[busy]);
  useEffect(()=>{if(!liveIdRef.current)return;let alive=true;const load=()=>api.get('/api/live/status/'+liveIdRef.current).then(r=>{if(alive){setHeartCount(Number(r.data.heartCount||0));setViewers(Number(r.data.viewers||0));}}).catch(()=>{});void load();const t=window.setInterval(load,2000);return()=>{alive=false;window.clearInterval(t);};},[busy]);
  const toggleMic=async()=>{const t=tracksRef.current[0];if(t){await t.setEnabled(!micOn);setMicOn(v=>!v);}};
  const toggleCamera=async()=>{const t=tracksRef.current[1];if(t){const next=!cameraOn;await t.setEnabled(next);setCameraOn(next);const firebaseToken=await auth.currentUser?.getIdToken();if(liveIdRef.current)await api.post('/api/live/camera',{firebaseToken,liveId:liveIdRef.current,cameraOn:next});}};
  const rotateCamera=async()=>{try{const list=await AgoraRTC.getCameras();if(list.length<2){notify('No second camera is available on this device.');return;}const next=(cameraIndex+1)%list.length;await tracksRef.current[1]?.setDevice(list[next].deviceId);setCameraIndex(next);}catch(e){notify(e instanceof Error?e.message:'Could not switch camera.');}};
  const sendComment=async(e:React.FormEvent)=>{e.preventDefault();if(!comment.trim()||!liveIdRef.current)return;try{const firebaseToken=await auth.currentUser?.getIdToken();await api.post('/api/live/comment',{firebaseToken,liveId:liveIdRef.current,text:comment.trim()});setComment('');}catch(e){notify(e instanceof Error?e.message:'Comment failed.');}};
  const sendHeart=async()=>{if(!liveIdRef.current)return;setHearts(v=>[...v,Date.now()+Math.random()]);try{const firebaseToken=await auth.currentUser?.getIdToken();const r=await api.post('/api/live/heart',{firebaseToken,liveId:liveIdRef.current});setHeartCount(Number(r.data.heartCount||0));}catch(e){notify(e instanceof Error?e.message:'Could not send heart.');}};
  const handleDoubleTap=(e:React.MouseEvent<HTMLElement>)=>{if((e.target as HTMLElement).closest('button,input,form,a'))return;void sendHeart();};
  const endLive=async()=>{try{tracksRef.current.forEach(t=>{t.stop();t.close();});tracksRef.current=[];const activeClient=clientRef.current;clientRef.current=null;await safeLeaveAgoraClient(activeClient);if(liveIdRef.current){const firebaseToken=await auth.currentUser?.getIdToken();await api.post('/api/live/end',{firebaseToken,liveId:liveIdRef.current}).catch(()=>undefined);}}finally{onClose();}};
  const share=async()=>{const url=window.location.href;if(navigator.share){try{await navigator.share({title:'Pardais Party Live',url});}catch{}}else{await navigator.clipboard?.writeText(url);notify('Live link copied.');}};
  const time=String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0');
  return <section className="live-experience solo-experience solo-host-broadcast pp-live-active" onDoubleClick={handleDoubleTap}>
    <div className="solo-camera-backdrop pp-live-video" ref={videoRef}>{!cameraOn&&<div className="pp-camera-off"><img src={profile.photoURL||'/resources/pardais-party-app-icon.png'} alt="Host"/><span><VideoOff/> Camera Off</span></div>}<div className="solo-camera-shade"/></div>
    {hearts.map(id=><span key={id} className="pp-floating-heart" onAnimationEnd={()=>setHearts(v=>v.filter(x=>x!==id))}>♥</span>)}
    <header className="experience-top solo-host-top"><div className="solo-host-identity pp-live-host"><img src={profile.photoURL||'/resources/pardais-party-app-icon.png'} alt=""/><div><b>{profile.displayName||profile.username||'Host'} <i>VIP {profile.vipLabel||profile.vipLevel||'—'}</i></b><small>ID: {profile.publicId||profile.username||'—'} · Lv.{profile.level||1}</small></div></div><button className="solo-exit-button" onClick={()=>void endLive()}><X/></button></header>
    <div className="solo-live-meta"><span className="live-pill-red">● {busy?'CONNECTING':'LIVE'}</span><span className="live-hd">HD · {time}</span><span className="live-viewers"><Users/> {viewers}</span><span className="pp-heart-total"><Heart fill="currentColor"/> {heartCount.toLocaleString()}</span><button className="solo-rank-button" onClick={()=>setRanking(v=>!v)}><Trophy/> Ranking</button><button onClick={()=>void share()} aria-label="Share"><Share2/></button></div>
    <div className="solo-live-title-chip"><b>{title}</b></div>
    <div className="pp-live-comments">{comments.slice(-5).map(c=><p key={c.id}><b>{c.name||'Member'}</b> {c.text}</p>)}</div>
    {ranking&&<div className="pp-live-ranking"><b><Trophy/> Live ranking</b><small>Gifts received during this live will appear here.</small></div>}
    {errorText&&<div className="solo-host-chat-locked">{errorText}</div>}
    <div className="solo-host-control-panel"><div className="solo-host-controls">
      <button className={micOn?'':'control-off'} onClick={()=>void toggleMic()}>{micOn?<Mic/>:<MicOff/>}<small>{micOn?'Mic On':'Mic Off'}</small></button>
      <button className={cameraOn?'':'control-off'} onClick={()=>void toggleCamera()}>{cameraOn?<Video/>:<VideoOff/>}<small>{cameraOn?'Camera On':'Camera Off'}</small></button>
      <button onClick={()=>void rotateCamera()}><Camera/><small>Flip Cam</small></button>
      <button onClick={()=>void share()}><Share2/><small>Share</small></button>
      <button className="leave-room" onClick={()=>void endLive()}><X/><small>End Live</small></button>
    </div>
    <form className="pp-live-composer" onSubmit={sendComment}><input value={comment} onChange={e=>setComment(e.target.value)} placeholder="Comment as host…"/><button disabled={!comment.trim()}><Send/></button></form>
    <small className="experience-disclaimer">{state} · Double-tap anywhere to send hearts</small></div>
  </section>;
}