/* build 86: strip the app's inline hand-drawn fill layers from filled controls and
   replace the hand-drawn goal bar with a clean one. Look only; no state is touched. */
(function(){
  var MARK='feTurbulence';
  var PROPS=['background-image','background-size','background-repeat','background-position','background-color','box-shadow'];
  function stripFill(el){
    var s=el.getAttribute&&el.getAttribute('style');
    if(!s||s.indexOf(MARK)<0)return;
    for(var i=0;i<PROPS.length;i++)el.style.removeProperty(PROPS[i]);
  }
  function flatBars(){
    var svgs=document.querySelectorAll('svg:not([class])');
    for(var i=0;i<svgs.length;i++){
      var s=svgs[i];
      if(s.getAttribute('data-wia-bar'))continue;
      var paths=s.querySelectorAll('path'),fill=null,track=null;
      for(var j=0;j<paths.length;j++){
        var sw=parseFloat(paths[j].getAttribute('stroke-width')||0);
        if(sw>=10&&!fill)fill=paths[j];
      }
      if(!fill)continue;
      for(var k=0;k<paths.length;k++){
        var sw2=parseFloat(paths[k].getAttribute('stroke-width')||0);
        if(sw2<10&&paths[k].getBBox().width>100){track=paths[k];break;}
      }
      var tb=track?track.getBBox():{x:0,width:parseFloat(s.getAttribute('width'))||1};
      var fb=fill.getBBox();
      var frac=Math.max(0,Math.min(1,(fb.x+fb.width-tb.x)/(tb.width||1)));
      var d=document.createElement('div');
      d.className='wia-bar';d.setAttribute('data-wia-bar','1');
      var bar=document.createElement('i');bar.style.width=(frac*100).toFixed(1)+'%';
      d.appendChild(bar);
      var wrap=s.parentElement;
      s.setAttribute('data-wia-bar','1');
      if(wrap){s.replaceWith(d);if(wrap.style&&wrap.getAttribute('style')&&/height/.test(wrap.getAttribute('style')))wrap.style.height='auto';}
    }
  }
  var t=0;
  function sweep(){
    var els=document.querySelectorAll('[style*="'+MARK+'"]');
    for(var i=0;i<els.length;i++)stripFill(els[i]);
    flatBars();
  }
  function start(){
    sweep();
    var mo=new MutationObserver(function(){
      if(t)return;
      t=setTimeout(function(){t=0;sweep();},50);
    });
    mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['style','class']});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
  setTimeout(sweep,700);setTimeout(sweep,1600);
})();
