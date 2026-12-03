export function workspaceDefaults(){return {libraryCollapsed:false,domainCollapsed:false,topicCollapsed:false,graphCollapsed:false,chatCollapsed:true,graphWidth:null,collapsedReaders:[]};}

export function stageLayout({graphCollapsed,readerCount,collapsedReaderCount,graphWidth},availableWidth){
  const hasReaders=readerCount>0,allReadersCollapsed=hasReaders&&readerCount===collapsedReaderCount;
  const onlyRails=Boolean(graphCollapsed&&(!hasReaders||allReadersCollapsed));
  const max=Math.min(1600,Math.max(240,availableWidth-328));
  const width=Math.min(max,Math.max(240,graphWidth??availableWidth*.43));
  const divider=hasReaders&&!graphCollapsed&&!allReadersCollapsed;
  let columns=graphCollapsed?'48px':'minmax(240px,1fr)',minWidth=graphCollapsed?48:240;
  if(hasReaders){
    if(allReadersCollapsed){columns=`${graphCollapsed?'48px':'minmax(240px,1fr)'} 0px ${readerCount*48}px`;minWidth+=readerCount*48;}
    else {columns=`${graphCollapsed?'48px':`${width}px`} ${divider?'8px':'0px'} minmax(320px,1fr)`;minWidth=graphCollapsed?368:568;}
  }
  return {hasReaders,allReadersCollapsed,onlyRails,divider,columns,minWidth,width,max};
}
