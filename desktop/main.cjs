const {app,BrowserWindow,Menu,shell,dialog,nativeImage}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
let service,win;
app.setName('知屿');
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
  app.whenReady().then(async()=>{
    try {
      const {startServer}=await import(pathToFileURL(path.join(__dirname,'../server/index.mjs')).href);
      const articleReader=require('./article-reader.cjs')({getService:()=>service,getParent:()=>win});
      service=await startServer({dataDir:app.getPath('userData'),resourceDir:path.join(app.getPath('documents'),'知屿资源库'),openArticle:r=>articleReader.open(r),revealPath:async(target,isFile)=>{if(isFile)shell.showItemInFolder(target);else await shell.openPath(target);}});
      createWindow();
      if(process.platform==='darwin')app.dock?.setIcon(nativeImage.createFromPath(path.join(__dirname,'assets/icon.png')));
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        {label:'知屿',submenu:[{role:'about',label:'关于知屿'},{type:'separator'},{role:'hide',label:'隐藏知屿'},{role:'hideOthers',label:'隐藏其他'},{role:'unhide',label:'显示全部'},{type:'separator'},{role:'quit',label:'退出知屿'}]},
        {label:'文件',submenu:[{label:'添加资源',accelerator:'CmdOrCtrl+I',click:()=>win?.webContents.executeJavaScript("document.getElementById('add-resource').click()")},{label:'打开资源目录',click:()=>shell.openPath(service.library.resourceDir)},{type:'separator'},{role:'close',label:'关闭窗口'}]},
        {label:'编辑',submenu:[{role:'undo',label:'撤销'},{role:'redo',label:'重做'},{type:'separator'},{role:'cut',label:'剪切'},{role:'copy',label:'复制'},{role:'paste',label:'粘贴'},{role:'selectAll',label:'全选'}]},
        {label:'视图',submenu:[{role:'reload',label:'重新载入'},{role:'togglefullscreen',label:'全屏'},{role:'toggleDevTools',label:'开发者工具'}]},
        {label:'窗口',submenu:[{role:'minimize',label:'最小化'},{role:'zoom',label:'缩放'},{role:'front',label:'全部置前'}]}
      ]));
      app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)createWindow();});
    }catch(error){dialog.showErrorBox('知屿无法启动',error.message);app.quit();}
  });
}
function createWindow(){
  win=new BrowserWindow({width:1540,height:960,minWidth:1040,minHeight:660,title:'知屿 · 本地知识工作台',titleBarStyle:'hiddenInset',trafficLightPosition:{x:20,y:20},backgroundColor:'#f6f5f1',webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  win.webContents.setWindowOpenHandler(({url})=>{if(/^https?:/.test(url))shell.openExternal(url);return {action:'deny'};});
  win.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith(service.url+'/')){event.preventDefault();if(/^https?:/.test(url))shell.openExternal(url);}});
  win.loadURL(service.url);
}
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
app.on('before-quit',()=>service?.server.close());
