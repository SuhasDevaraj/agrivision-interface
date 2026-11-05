const toast = document.getElementById('toast');
let toastTimer;
function notify(message){toast.textContent=message;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),3000)}

document.querySelectorAll('[data-valve]').forEach(button=>button.addEventListener('click',()=>notify('Demo mode: connect the farm controller before operating valves.')));
document.querySelectorAll('.suggestions button').forEach(button=>button.addEventListener('click',()=>{document.getElementById('askInput').value=button.textContent;document.getElementById('askForm').requestSubmit()}));
document.getElementById('askForm').addEventListener('submit',event=>{
  event.preventDefault();const input=document.getElementById('askInput');const question=input.value.trim();if(!question)return;
  const bubble=document.createElement('div');bubble.className='chat-bubble user-bubble';bubble.innerHTML='<span class="bot-avatar">VK</span><div><b>You</b><p></p></div>';bubble.querySelector('p').textContent=question;
  const assistant=document.querySelector('.assistant');assistant.insertBefore(bubble,document.querySelector('.suggestions'));
  const answer=document.createElement('div');answer.className='chat-bubble answer-bubble';answer.innerHTML='<span class="bot-avatar">✳</span><div><b>AgriVision</b><p></p></div>';
  const q=question.toLowerCase();let response='I can help with farm questions once the AI brain and data services are connected. The readings on this screen are sample values.';
  if(q.includes('soil temperature'))response='The sample soil temperature is 22.4°C. Live readings will appear here after the farm controller connects.';
  else if(q.includes('water')||q.includes('irrigat'))response='In this demo, Zone B is at 29% moisture and the local rain chance is 20%. The dashboard suggests checking again in 6 hours. This is a sample recommendation; no valve command has been sent.';
  else if(q.includes('moisture'))response='The sample moisture readings are Zone A 38% and Zone B 29%. Connect both soil probes to see live zone readings.';
  answer.querySelector('p').textContent=response;assistant.insertBefore(answer,document.querySelector('.suggestions'));
  if(localStorage.getItem('agriSaveMemory')==='true'){
    let history=[];try{history=JSON.parse(localStorage.getItem('agriConversationMemory')||'[]')}catch{}
    history.unshift({date:new Date().toLocaleString(),question,answer:response});localStorage.setItem('agriConversationMemory',JSON.stringify(history.slice(0,100)));
  }
  input.value='';assistant.scrollIntoView({behavior:'smooth',block:'nearest'});
});

document.getElementById('micButton').addEventListener('click',()=>{
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Recognition){notify('Voice input needs a browser with speech recognition.');return}
  const recognition=new Recognition();recognition.lang='en-IN';recognition.interimResults=false;
  notify('Listening… say your question.');recognition.onresult=e=>{document.getElementById('askInput').value=e.results[0][0].transcript;document.getElementById('askForm').requestSubmit()};recognition.onerror=()=>notify('Voice input could not start. Check microphone access.');recognition.start();
});

document.querySelectorAll('.map-controls button').forEach((button,index)=>button.addEventListener('click',()=>notify(['Zoom in is available when the live field view is connected.','Zoom out is available when the live field view is connected.','Field view expands when a camera feed is connected.'][index])));
document.querySelectorAll('.outline-btn').forEach(button=>button.addEventListener('click',()=>notify('Device management will be available when the ESP32 connection is configured.')));
document.querySelectorAll('.insight-empty .small-btn').forEach(button=>button.addEventListener('click',()=>notify('Image analysis is planned for the AI services connection.')));
document.querySelectorAll('.field-bottom .small-btn').forEach(button=>button.addEventListener('click',()=>notify('No camera captures yet. Connect a camera or drone feed to review images.')));
document.querySelectorAll('.text-button').forEach(button=>button.addEventListener('click',event=>{if(button.getAttribute('href')===null){event.preventDefault();notify('This section will open when its data source is connected.')}}));
