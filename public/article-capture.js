const captureApi=window.zhiyuArticle;
const captureStatus=document.getElementById('capture-status');
if(captureApi){
  captureApi.state().then(data=>document.getElementById('capture-title').textContent=data.title==='mp.weixin.qq.com'?'公众号原文':data.title);
  captureApi.onStatus(data=>captureStatus.textContent=data.message);
  document.getElementById('capture-reload').onclick=()=>captureApi.reload();
  document.getElementById('capture-external').onclick=()=>captureApi.external();
  document.getElementById('capture-save').onclick=async()=>{
    const button=document.getElementById('capture-save');button.disabled=true;captureStatus.textContent='正在提取当前页面正文…';
    try{const result=await captureApi.capture();captureStatus.textContent=result.ok?'正文已保存，回到知屿阅读面板即可查看提要。':result.error;}catch(error){captureStatus.textContent=error.message;}finally{button.disabled=false;}
  };
}else {captureStatus.textContent='请从知屿桌面版的公众号资源面板打开此窗口。';document.querySelectorAll('button').forEach(button=>button.disabled=true);}
