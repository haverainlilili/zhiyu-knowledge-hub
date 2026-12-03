const {BrowserWindow,WebContentsView,ipcMain,shell,session}=require('electron');
const path=require('node:path');

module.exports=function createArticleReader({getService,getParent}){
  const contexts=new Map();
  function context(event){const value=contexts.get(event.sender.id);if(!value)throw new Error('无效的文章窗口。');return value;}
  ipcMain.handle('zhiyu-article-state',event=>{const c=context(event);return {title:c.resource.title,url:c.resource.sourceUrl};});
  ipcMain.handle('zhiyu-article-reload',event=>{const c=context(event);c.view.webContents.reload();});
  ipcMain.handle('zhiyu-article-external',event=>shell.openExternal(context(event).resource.sourceUrl));
  ipcMain.handle('zhiyu-article-capture',async event=>{
    const c=context(event);
    try{
      const url=c.view.webContents.getURL();
      if(new URL(url).hostname!=='mp.weixin.qq.com')throw new Error('请先返回公众号文章页面。');
      const html=await c.view.webContents.executeJavaScript('document.documentElement.outerHTML');
      const r=await getService().library.capturePage(c.resource.id,{html,url});
      getParent()?.focus();return {ok:true,title:r.title};
    }catch(error){return {ok:false,error:error.message};}
  });
  const articleSession=session.fromPartition('persist:zhiyu-articles');
  articleSession.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  articleSession.setPermissionCheckHandler(()=>false);
  articleSession.on('will-download',event=>event.preventDefault());
  return {open(resource){
    for(const c of contexts.values())if(c.resource.id===resource.id){c.window.show();c.window.focus();return;}
    const window=new BrowserWindow({width:1100,height:880,minWidth:760,minHeight:600,title:'公众号原文 · 知屿',backgroundColor:'#fff',webPreferences:{preload:path.join(__dirname,'article-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
    const view=new WebContentsView({webPreferences:{session:articleSession,contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
    const c={window,view,resource};const senderId=window.webContents.id;contexts.set(senderId,c);window.contentView.addChildView(view);
    const layout=()=>{const [width,height]=window.getContentSize();view.setBounds({x:0,y:106,width,height:Math.max(0,height-106)});};layout();window.on('resize',layout);
    const notify=data=>{if(!window.isDestroyed())window.webContents.send('zhiyu-article-status',data);};
    view.webContents.on('did-start-loading',()=>notify({message:'正在加载原文…'}));
    view.webContents.on('did-finish-load',()=>notify({message:'看到完整正文后，点击右侧“导入当前正文”。若出现验证，请在下方自行完成。'}));
    view.webContents.on('did-fail-load',(_event,code,description,_url,isMainFrame)=>{if(isMainFrame&&code!==-3)notify({message:`原文加载失败：${description}。可以在微信中复制正文，返回资源面板使用“粘贴正文”。`});});
    view.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    view.webContents.on('will-navigate',(event,url)=>{let target;try{target=new URL(url);}catch{event.preventDefault();return;}if(target.protocol!=='https:'||!['mp.weixin.qq.com','weixin110.qq.com'].includes(target.hostname)){event.preventDefault();if(target.protocol==='https:')shell.openExternal(url);}});
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',event=>event.preventDefault());
    window.on('closed',()=>{contexts.delete(senderId);if(!view.webContents.isDestroyed())view.webContents.close({waitForBeforeUnload:false});});
    window.loadURL(`${getService().url}/article-capture.html`);
    view.webContents.loadURL(resource.sourceUrl).catch(()=>{});
  }};
};
