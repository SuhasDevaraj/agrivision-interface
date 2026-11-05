(() => {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const token = params.get('farm');
  const apiBase = String(params.get('api') || 'https://agrivision-brain.onrender.com').replace(/\/+$/,'');
  const field = $('holoField');
  let scale=1,rotation=0,x=0,y=0;
  let start=null;
  const points=new Map();
  let pinch=null;
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function draw(){field.style.transform=`translate(${x}px,${y}px) scale(${scale}) rotate(${rotation}deg)`}
  $('zoomIn').onclick=()=>{scale=Math.min(2.8,scale+.15);draw()};
  $('zoomOut').onclick=()=>{scale=Math.max(.65,scale-.15);draw()};
  $('rotateLeft').onclick=()=>{rotation-=15;draw()};
  $('rotateRight').onclick=()=>{rotation+=15;draw()};
  $('resetView').onclick=()=>{scale=1;rotation=0;x=0;y=0;draw()};
  $('holoFullscreen').onclick=()=>document.documentElement.requestFullscreen?.();
  const stage=$('stage');
  stage.addEventListener('pointerdown',event=>{
    points.set(event.pointerId,{x:event.clientX,y:event.clientY});stage.setPointerCapture(event.pointerId);
    if(points.size===1)start={x:event.clientX-x,y:event.clientY-y};
    if(points.size===2){const [a,b]=[...points.values()];pinch={distance:distance(a,b),scale};start=null}
  });
  stage.addEventListener('pointermove',event=>{
    if(!points.has(event.pointerId))return;
    points.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(points.size>1&&pinch){const [a,b]=[...points.values()];scale=Math.max(.65,Math.min(2.8,pinch.scale*distance(a,b)/Math.max(1,pinch.distance)));draw()}
    else if(start){x=event.clientX-start.x;y=event.clientY-start.y;draw()}
  });
  const end=event=>{points.delete(event.pointerId);pinch=null;if(points.size===0)start=null;else{const p=[...points.values()][0];start={x:p.x-x,y:p.y-y}}};
  stage.addEventListener('pointerup',end);stage.addEventListener('pointercancel',end);
  stage.addEventListener('wheel',event=>{event.preventDefault();scale=Math.max(.65,Math.min(2.8,scale+(event.deltaY<0?.08:-.08)));draw()},{passive:false});

  function connection(text,live=false){const node=$('holoConnection');node.lastChild.textContent=' '+text;node.classList.toggle('paired-live',live)}
  function showState(data){
    const s=data.sensors;
    $('phoneMoistureA').textContent=Math.round(s.moistureA)+'%';
    $('phoneMoistureB').textContent=Math.round(s.moistureB)+'%';
    const threshold=Number(s.moistureThreshold||30);
    const low=[];if(s.moistureA<threshold)low.push('Zone A');if(s.moistureB<threshold)low.push('Zone B');
    $('phoneAlert').textContent=low.length?'Review '+low.join(' & '):s.raining?'Rain sensor wet':'Sensors connected';
    $('phoneUpdated').textContent='Live from laptop · '+new Date(data.updatedAt).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit'});
    $('phoneSync').lastChild.textContent=' LIVE SENSOR SYNC';
    connection('LIVE SENSOR SYNC',true);
  }
  async function sync(){
    if(!token){connection('PAIR FROM LAPTOP');$('phoneUpdated').textContent='Open Pair phone display on the laptop and use the shared link.';return}
    try{
      const response=await fetch(apiBase+'/api/display/'+encodeURIComponent(token),{cache:'no-store',signal:AbortSignal.timeout(10000)});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'Waiting for the laptop dashboard.');
      showState(data);
    }catch(error){
      connection('WAITING FOR LAPTOP');$('phoneSync').lastChild.textContent=' Waiting for laptop';
      $('phoneUpdated').textContent=error.name==='TimeoutError'?'Connection timed out. Retrying…':'Waiting for live sensor readings. Keep the laptop dashboard open.';
    }
  }
  sync();setInterval(sync,8000);
})();
