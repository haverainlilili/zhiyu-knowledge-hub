import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {load} from 'cheerio';
const base=process.env.ZHIYU_TEST_PACKAGE_ROOT?pathToFileURL(path.join(process.env.ZHIYU_TEST_PACKAGE_ROOT,'public')+path.sep):new URL('../public/',import.meta.url);
const {renderSummarySource}=await import(new URL('summary-source.js',base));

test('AI 总结来源使用保存的原始网址，保留查询参数，历史记录重复渲染不改正文',()=>{
  const resource={summaryMethod:'ai',summary:'文章介绍智能体记忆。模型输出中的 https://other.example 不应成为来源。',sourceType:'link',sourceUrl:'https://mp.weixin.qq.com/s/article?__biz=example&mid=123#section',finalUrl:'https://redirect.example/article'};
  const before=structuredClone(resource),html=renderSummarySource(resource),$=load(html);
  assert.equal($('.summary-source').text(),`来源网址：${resource.sourceUrl}`);
  assert.equal($('a').attr('href'),resource.sourceUrl);assert.equal($('a').attr('target'),'_blank');assert.equal($('a').attr('rel'),'noopener noreferrer');
  assert.equal(renderSummarySource(resource),html);assert.deepEqual(resource,before);
  const next={...resource,summary:'新的中文总结。',sourceUrl:'http://example.org/new?query=agent&lang=zh'};
  assert.equal(load(renderSummarySource(next))('a').attr('href'),next.sourceUrl);
  for(const summaryMethod of ['manual','extractive','metadata',null])assert.equal(renderSummarySource({...resource,summaryMethod}),'');
  assert.equal(renderSummarySource({...resource,summary:''}),'');
});

test('来源缺失时给出提示，拒绝非网页协议和凭据，网址文字正确转义',()=>{
  const resource={summaryMethod:'ai',summary:'中文摘要。',sourceType:'file',sourceUrl:null};
  const missing=load(renderSummarySource(resource));assert.equal(missing('a').length,0);assert.match(missing('.summary-source').text(),/本地文件.*未提供来源网址/);
  for(const sourceUrl of ['javascript:alert(1)','data:text/html,<svg>','file:///tmp/article','https://user:password@example.org/','//example.org/','https://exa\nmple.org/',null,{}]){
    const $=load(renderSummarySource({...resource,sourceType:'link',sourceUrl}));assert.equal($('a').length,0);assert.match($('.summary-source').text(),/未提供有效的来源网址/);
  }
  const sourceUrl='https://example.org/?q="<img/src=x>"&name=\'article\'';
  const $=load(renderSummarySource({...resource,sourceUrl}));assert.equal($('a').attr('href'),sourceUrl);assert.equal($('a').text(),sourceUrl);assert.equal($('img,script,svg').length,0);
});
