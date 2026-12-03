const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('zhiyuArticle',{
  state:()=>ipcRenderer.invoke('zhiyu-article-state'),
  capture:()=>ipcRenderer.invoke('zhiyu-article-capture'),
  reload:()=>ipcRenderer.invoke('zhiyu-article-reload'),
  external:()=>ipcRenderer.invoke('zhiyu-article-external'),
  onStatus:callback=>ipcRenderer.on('zhiyu-article-status',(_event,data)=>callback(data))
});
