import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { emit } from './emit.js';
import { INT, STR, UNIT, BOOL, FLOAT, U8, num, list, map, opt, res, fn, struct, enumeration } from './types.js';

const dir = fileURLToPath(new URL('../.cache/emit/', import.meta.url));
mkdirSync(dir, { recursive:true });
const pos = { file:'shop.magic', line:12 };
const e = (e,t,data = {}) => ({ e,t,...pos,...data });
const s = (k,data = {}) => ({ k,...pos,...data });
let id = 0;
const local = (name,t,mode = 'own',taken = false) => ({ id:++id,name,t,mode,taken });
const fun = (name,body,params = [],ret = UNIT,err = null) => ({ id:++id,name,body,params,ret,err,...pos });
const get = local => e('local',local.t,{ local });
const int = (value,t = INT) => e('int',t,{ value:BigInt(value) });
const float = (value,t = FLOAT) => e('float',t,{ value });
const bool = value => e('bool',BOOL,{ value });
const str = value => e('str',STR,{ value });
const text = (...parts) => e('text',STR,{ parts });
const args = values => values.map(v => v.e ? { mode:'read',value:v } : v);
const mut = value => ({ mode:'mut',value });
const take = value => ({ mode:'take',value });
const built = (name,t,...vs) => e('built',t,{ name,args:args(vs) });
const call = (f,...vs) => e('call', f.err ? res(f.ret,f.err) : f.ret,{ fn:f.id,args:args(vs) });
const ref = f => e('fnref',fn(f.params,f.ret,f.err),{ fn:f.id });
const bin = (op,l,r,t = l.t) => e('bin',t,{ op,l,r });
const eq = (l,r) => bin('==',l,r,BOOL);
const move = of => e('move',of.t,{ of });
const copy = of => e('copy',of.t,{ of });
const view = of => e('view',of.t,{ of });
const some = of => e('some',opt(of.t),{ of });
const none = t => e('none',opt(t));
const otherwise = (of,value,body = [],err = null) => e('else',of.t.of ?? of.t.ok,{ of,value,body,err });
const attempt = of => e('try',of.t.ok,{ of });
const array = (of,...items) => e('list',list(of),{ items });
const make = (t,...fields) => e('make',t,{ fields });
const field = (of,i) => e('field',of.t.fields[i].t,{ of,i });
const index = (of,at) => e('index',of.t.of ?? of.t.to ?? U8,{ of,at });
const slice = (of,from,to) => e('slice',of.t,{ of,from,to });
const drop = value => s('drop',{ value });
const print = v => drop(built('print',UNIT,v));
const change = (op,...args) => drop(built(op,UNIT,...args));
const letIn = (local,value) => s('let',{ local,value });
const set = (place,value,op) => s(op ? 'setop' : 'set',{ place,value,op });
const ret = value => s('return',{ value });
const check = (l,r) => s('assert',{ cond:eq(l,r),text:'a == b',l,r });
const range = (local,from,to,body,closed = false) => s('range',{ local,from,to,body,closed });

function build(label,body,fns = [],opts = {}) {
  const main = fun('main',body,[],UNIT,opts.err);
  const core = { fns:[...fns,main], main:main.id, tests:opts.tests ?? [], types:opts.types ?? [], externs:[], usesThreads:true };
  const c = emit(core,{ leaks:true,test:opts.test });
  return compile(label,c);
}

function compile(label,c) {
  const path = dir+label;
  writeFileSync(path+'.c',c);
  const flags = ['-std=c11','-Wall','-Wextra','-Werror','-pedantic','-O1','-pthread',
    '-fsanitize=address,undefined','-fno-sanitize-recover=all'];
  const cc = spawnSync(process.env.CC || 'cc',[...flags,path+'.c','-lm','-o',path],
    { encoding:'utf8',env:{ ...process.env,TMPDIR:dir },timeout:20000 });
  assert.equal(cc.status,0,cc.stderr || String(cc.error));
  return ({ stdout = '',stderr = '',status = 0,input = '',args = [],seed = '123' } = {}) => {
    const r = spawnSync(path,args,{ encoding:'utf8',input,env:{ ...process.env,MAGIC_SEED:seed },timeout:15000 });
    assert.equal(r.status,status,r.stderr || String(r.error ?? r.signal));
    assert.equal(r.stderr,stderr);
    if (typeof stdout === 'function') stdout(r.stdout);
    else assert.equal(r.stdout,stdout);
  };
}

test('checked arithmetic, wrapping, conversions, literals and short circuit', () => {
  const max = int(18446744073709551615n,num('U64'));
  const conv = (of,t,wrap = false) => e('conv',t,{ of,wrap });
  const bad = eq(bin('/',int(1),int(0)),int(0));
  const n = local('i',INT);
  build('numbers',[
    check(bin('*%',int(65535,num('U16')),int(65535,num('U16'))),int(1,num('U16'))),
    check(bin('>>',bin('<<',int(1),int(63)),int(63)),int(-1)),
    check(bin('-%',int(0,U8),int(1,U8)),int(255,U8)),
    check(bin('+%',max,int(1,max.t)),int(0,max.t)),
    check(e('un',INT,{ op:'-',of:int(7) }),int(-7)),
    check(conv(max,U8,true),int(255,U8)), check(conv(float(-2.9),INT),int(-2)),
    check(conv(int(1),FLOAT),float(1)), check(built('abs',INT,int(-8)),int(8)),
    check(built('sqrt',FLOAT,float(9)),float(3)),
    check(e('and',BOOL,{ l:bool(false),r:bad }),bool(false)),
    check(e('or',BOOL,{ l:bool(true),r:bad }),bool(true)),
    print(text(max,' ',int(-9223372036854775808n),' ',float(1.23),' ',float(-0),' ',float(Infinity),' ',float(NaN))),
    print(float(1.2345678901234567)),print(float(1.2,num('F32'))),
    range(n,int(9223372036854775807n),int(9223372036854775807n),[print(get(n)),s('continue')],true),
    drop(e('unit',UNIT))
  ])({ stdout:'18446744073709551615 -9223372036854775808 1.23 -0.0 inf nan\n1.2345678901234567\n1.2\n9223372036854775807\n' });
});

test('bytes, views, parsing, string growth, input and output', () => {
  const x = local('text',STR), a = get(x), byte = local('byte',U8,'view');
  const string = (name,...vs) => built('Str.'+name,STR,...vs);
  const split = (s,d) => built('Str.split',list(STR),s,d);
  build('strings',[
    letIn(x,str('apple')),change('Str.push',mut(a),str('s')),set(a,slice(a,int(0),int(5)),'+'),
    change('Str.push_byte',mut(a),int(33,U8)),print(a),
    check(index(a,int(0)),int(97,U8)),
    change('Str.clear',mut(a)),change('Str.reserve',mut(a),int(50)),
    check(built('Str.is_empty',BOOL,a),bool(true)),
    print(view(string('trim',text('  hi \t')))),
    print(string('upper',string('lower',str('AéZ')))),
    print(string('replace',string('repeat',str('cat'),int(2)),str('a'),str('!'))),
    print(split(str('a\0b/?/'),str('/'))),print(built('Str.lines',list(STR),str('a\r\nb\n'))),
    print(built('List.join',STR,split(str('aa,bb'),str(',')),str(' '))),
    ...['starts_with','ends_with','contains'].map(name => check(built('Str.'+name,BOOL,str('aba'),str('a')),bool(true))),
    check(built('Str.find',opt(INT),str('abc'),str('bc')),some(int(1))),
    print(built('Str.to_int',opt(INT),str('123'))),print(built('Str.to_float',opt(FLOAT),str('1.5'))),
    print(built('Str.to_int',opt(INT),str('2\0'))),
    s('each',{ local:byte,over:str('az'),body:[print(get(byte))] }),
    print(built('args',list(STR))),change('write',str('> ')),
    print(otherwise(built('read_line',opt(STR)),str('empty'))),print(built('read_all',STR)),
    change('print_err',str('done'))
  ])({ args:['word'],input:'first\r\nlast',stderr:'done\n',
    stdout:'applesapple!\nhi\nAéZ\nc!tc!t\n["a\\0b", "?", ""]\n["a", "b"]\naa bb\n123\n1.5\nnone\n97\n122\n["word"]\n> first\nlast\n' });
});

test('list mutations, views, copies and loops over fresh values', () => {
  const l = local('list',list(STR)), xs = get(l), i = local('i',INT), v = local('item',STR,'viewmut');
  const action = (op,...args) => change('List.'+op,mut(xs),...args);
  const read = (op,...args) => view(built('List.'+op,opt(STR),xs,...args));
  build('lists',[
    letIn(l,built('List.filled',l.t,int(2),text('z'))),action('reserve',int(20)),
    action('push',take(text('a'))),action('insert',int(1),take(text('b'))),action('swap',int(0),int(2)),
    action('reverse'),action('sort'),action('sort'),
    check(copy(xs),array(STR,str('a'),str('b'),str('z'),str('z'))),
    check(built('List.contains',BOOL,xs,str('b')),bool(true)),check(built('List.find',opt(INT),xs,str('z')),some(int(2))),
    print(read('first')),print(read('last')),print(read('get',int(-1))),
    print(built('List.remove',STR,mut(xs),int(0))),print(built('List.pop',opt(STR),mut(xs))),
    set(index(xs,int(1)),text('y')),s('each',{ index:i,local:v,over:xs,body:[set(get(v),text(get(i)),'+')] }),
    print(copy(slice(xs,int(1),null))),action('clear'),print(xs),
    s('each',{ local:v,over:array(STR,text('loop'),text('end')),body:[print(get(v)),s('break')] })
  ])({ stdout:'"a"\n"z"\nnone\na\n"z"\n["y1"]\n[]\nloop\n' });
});

test('maps grow, probe, overwrite, remove and iterate in insertion order', () => {
  const t = map(STR,STR), m = local('m',t), x = get(m), i = local('i',INT);
  const key = local('key',STR,'view'), val = local('val',STR,'viewmut');
  const run = build('maps',[
    letIn(m,e('maplit',t,{ items:[[text('b'),text('old')],[text('a'),text('1')]] })),
    set(index(x,text('b')),text('2')),print(x),
    check(built('Map.has',BOOL,x,str('a')),bool(true)),print(index(x,str('b'))),
    print(view(built('Map.get',opt(STR),x,str('a')))),
    s('eachmap',{ over:x,key,val,body:[set(get(val),get(key),'+')] }),
    print(built('Map.keys',list(STR),x)),print(built('Map.values',list(STR),x)),
    print(built('Map.remove',opt(STR),mut(x),str('b'))),print(index(x,str('a'))),
    range(i,int(0),int(500),[set(index(x,text(get(i))),text(get(i)))]),
    check(copy(x),x),check(built('Map.len',INT,x),int(501)),
    change('Map.clear',mut(x)),print(x)
  ]);
  for (const seed of ['0','1','99871']) run({ seed,stdout:'["b": "2", "a": "1"]\n2\n"1"\n["b", "a"]\n["2b", "1a"]\n"2b"\n1a\n[:]\n' });
});

test('map updates reuse only a stable key and keep arithmetic checks', () => {
  const t = map(STR,INT), m = local('m',t), k = local('key',STR);
  const arg = local('key',STR,'mut'), step = fun('step',[set(get(arg),str('b')),ret(int(2))],[arg],INT);
  const read = view(built('Map.get',opt(INT),get(m),get(k)));
  const add = by => set(index(get(m),copy(get(k))),bin('+',otherwise(read,int(0)),by));
  const run = build('update',[
    letIn(m,e('maplit',t,{ items:[] })),letIn(k,text('a')),
    add(int(1)),add(int(1)),add(call(step,mut(get(k)))),print(get(m)),
    s('if',{ cond:eq(built('read_all',STR),str('overflow')),then:[add(int(9223372036854775807n))],else:[] })
  ],[step]);
  const stdout = '["a": 2, "b": 4]\n';
  run({ stdout });
  run({ stdout,input:'overflow',status:70,stderr:'trapped: integer overflow\n  at shop.magic:12\n' });
});

const member = (name,t,boxed = false) => ({ name,t,boxed });
const variant = (t,i,...fields) => e('variant',t,{ i,fields });

test('stable sort of large records, hostile comparator, function values and extern calls', () => {
  const t = struct('Record');
  t.fields = [member('n',INT),member('label',STR)];
  const a = local('a',t,'read'), b = local('b',t,'read');
  const less = fun('less',[ret(bin('<',field(get(a),0),field(get(b),0),BOOL))],[a,b],BOOL);
  const lies = fun('lies',[ret(bool(true))],[a,b],BOOL);
  const l = local('records',list(t)), xs = get(l);
  const items = Array.from({ length:42 },(_,i) => make(t,int(i%3),text(String(i))));
  const expected = Array.from({ length:42 },(_,i) => items[i%14*3+Math.floor(i/14)]);
  const first = index(xs,int(0)), last = index(xs,int(41));
  const cmp = local('compare',ref(less).t);
  build('sort',[
    letIn(l,array(t,...items)),letIn(cmp,ref(less)),
    change('List.sort_by',mut(xs),get(cmp)),
    check(e('callptr',BOOL,{ of:get(cmp),args:args([first,last]) }),bool(true)),
    check(xs,array(t,...expected)),print(first),
    change('List.sort_by',mut(xs),ref(lies)),check(built('List.len',INT,xs),int(42)),
    print(e('extern',FLOAT,{ name:'cos',args:args([float(0)]) })),
    print(e('extern',num('I32'),{ name:'atoi',args:args([slice(str('01234'),int(1),int(3))]) }))
  ],[less,lies],{ types:[t,l.t] })({ stdout:'Record(n: 0, label: "0")\n1.0\n12\n' });
});

test('moves, replacement, field extraction, scope exits, drop and text methods', () => {
  const t = struct('Ticket'), pair = struct('Tickets');
  t.fields = [member('label',STR)];
  pair.fields = [member('first',t),member('second',t)];
  const self = local('self',t,'mut'), read = local('self',t,'read');
  const close = fun('drop',[print(text('drop ',field(get(self),0)))],[self]);
  const label = fun('text',[ret(text('ticket ',field(get(read),0)))],[read],STR);
  t.drop = close.id;
  t.text = label.id;
  const ticket = label => make(t,text(label));
  const x = local('x',t,'own',true), p = local('pair',pair,'own',true), y = local('y',t);
  const z = local('z',t,'own',true);
  const pass = fun('pass',[ret(move(get(z)))],[z],t);
  const i = local('i',INT), u = local('u',t), item = local('item',t,'own',true);
  build('drop',[
    letIn(x,ticket('a')),set(get(x),ticket('b')),
    s('if',{ cond:bool(true),then:[print(call(pass,take(move(get(x)))))],else:[] }),
    set(get(x),ticket('c')),
    s('block',{ body:[letIn(p,make(pair,ticket('d'),ticket('e'))),letIn(y,move(field(get(p),0))),print(get(y))] }),
    range(i,int(0),int(4),[letIn(u,make(t,text(get(i)))),
      s('if',{ cond:eq(get(i),int(0)),then:[s('continue')],else:[s('break')] })]),
    s('iflet',{ local:item,of:some(ticket('f')),then:[drop(move(get(item)))],else:[] }),
    ret()
  ],[close,label,pass])({ stdout:'drop a\nticket b\ndrop b\ndrop e\nticket d\ndrop d\ndrop 0\ndrop 1\ndrop f\ndrop c\n' });
});

test('left-to-right evaluation of do, switch, else and try with cleanup on failure', () => {
  const t = enumeration('Problem');
  t.variants = [{ name:'Bad',fields:[member('reason',STR)] },{ name:'Empty',fields:[] }];
  const reason = local('reason',STR), err = local('err',t,'own',true), out = local('out',STR);
  const errValue = variant(t,0,text('gone')), optValue = local('option',opt(STR));
  const fail = fun('failure',[s('fail',{ value:errValue })],[],STR,t);
  const ok = fun('ok',[ret(text('good'))],[],STR,t);
  const p = local('p',STR,'own'), q = local('q',STR,'own');
  const both = fun('both',[ret(bin('+',get(p),get(q)))],[p,q],STR);
  const temp = local('temp',STR), i = local('i',INT);
  const showErr = s('switch',{ on:move(get(err)),take:true,arms:[
    { tests:[{ variant:0 }],binds:[{ local:reason,field:0 }],body:[print(get(reason))] },
    { tests:[{ variant:1 }],binds:[],body:[] }
  ] });
  const choose = e('do',STR,{ local:out,body:[
    s('switch',{ on:int(3),take:false,arms:[
      { tests:[{ lit:int(0) },{ from:int(1),to:int(3),closed:true }],binds:[],body:[print(str('first')),set(get(out),text('A'))] },
      { tests:[{ any:true }],binds:[],body:[set(get(out),text('B'))] }
    ] })
  ] });
  const bad = fun('propagate',[
    letIn(temp,text('temporary')),
    ret(call(both,take(text('left')),take(attempt(call(fail)))))
  ],[],STR,t);
  const value = local('value',STR,'view');
  build('flow',[
    print(call(both,take(choose),take(otherwise(call(fail),text('!'),[showErr],err)))),
    print(attempt(call(ok))),drop(call(fail)),drop(call(ok)),
    letIn(optValue,some(text('view'))),
    s('switch',{ on:get(optValue),take:false,arms:[
      { tests:[{ none:true }],binds:[],body:[] },
      { tests:[{ some:true }],binds:[{ local:value,field:0 }],body:[print(get(value))] }
    ] }),
    letIn(i,int(0)),s('while',{ cond:bin('<',get(i),int(2),BOOL),body:[
      set(get(i),int(1),'+'),drop(otherwise(none(STR),null,[s('continue')]))
    ] }),
    print(attempt(call(bad)))
  ],[ok,fail,both,bad],{ err:t })({ status:1,stdout:'first\ngone\nA!\ngood\nview\n',stderr:'failed: Bad(reason: "gone")\n' });
});

test('million-node recursive optional chain releases without recursion', () => {
  const node = struct('Node'), link = opt(node);
  node.fields = [member('value',INT),member('next',link,true)];
  const head = local('head',link,'own',true), i = local('i',INT), n = local('node',node,'view');
  build('chain',[
    letIn(head,none(node)),
    range(i,int(0),int(1000000),[set(get(head),some(make(node,get(i),move(get(head)))))]),
    s('iflet',{ local:n,of:get(head),then:[print(field(get(n),0))],else:[] })
  ],[],{ types:[node,link] })({ stdout:'999999\n' });
});

test('absent recursive fields support views, copies, mutation, replacement and moves', () => {
  const node = struct('Branch'), link = opt(node);
  node.fields = [member('label',STR),member('left',link,true),member('right',link,true)];
  const leaf = name => make(node,text(name),none(node),none(node));
  const arg = local('child',link,'mut'), branch = local('branch',node,'own',true);
  const fill = fun('fill',[set(get(arg),some(leaf('new')))],[arg]);
  const left = field(get(branch),1), right = field(get(branch),2);
  const child = local('child',node,'view');
  build('branches',[
    letIn(branch,leaf('root')),check(copy(get(branch)),get(branch)),print(left),
    drop(call(fill,mut(left))),check(right,none(node)),
    s('iflet',{ local:child,of:left,then:[print(field(get(child),0))],else:[] }),
    set(right,copy(left)),set(left,none(node)),print(move(right)),
    set(get(branch),leaf('again')),print(move(left))
  ],[fill])({ stdout:'none\nnew\nBranch(label: "new", left: none, right: none)\nnone\n' });
});

test('together captures by mode, joins threads and writes whole lines', () => {
  const s1 = local('a',STR,'own',true), s2 = local('b',STR), n = local('n',INT);
  const x = local('x',STR,'own',true), i = local('i',INT), y = local('y',INT,'mut');
  const work = fun('work',[range(i,int(0),int(80),[print(get(x))]),ret(move(get(x)))],[x],STR);
  const changeN = fun('inc',[set(get(y),int(1),'+')],[y]);
  const r1 = local('left',STR), r2 = local('right',STR);
  const large = a => built('Str.repeat',STR,str(a),int(300));
  build('threads',[
    letIn(s1,large('a')),letIn(s2,large('b')),letIn(n,int(5)),
    s('together',{ parts:[
      { local:r1,call:call(work,take(move(get(s1)))) },
      { local:null,call:call(changeN,mut(get(n))) },
      { local:r2,call:call(work,take(copy(get(s2)))) }
    ] }),
    check(get(n),int(6)),check(get(r1),large('a')),check(get(r2),get(s2))
  ],[work,changeN])({ stdout:out => {
    const rows = out.trimEnd().split('\n');
    assert.equal(rows.length,160);
    for (const ch of ['a','b']) assert.equal(rows.filter(s => s === ch.repeat(300)).length,80);
  } });
});

function ioError() {
  const io = enumeration('IoError');
  io.variants = ['NotFound','Denied','Other'].map((name,i) => ({
    name,fields:[member('path',STR),...(i === 2 ? [member('why',STR)] : [])]
  }));
  return io;
}

test('file errors own their paths, test entry runs without main', () => {
  const io = ioError();
  const path = str(dir+'roundtrip.txt');
  const read = p => built('read_file',res(STR,io),p);
  const run = fun('run',[
    drop(attempt(built('write_file',res(UNIT,io),path,text('a\0b')))),
    check(attempt(read(path)),str('a\0b')),
    print(otherwise(read(text('absent\0file')),text('no file'))),
    drop(read(text(dir+'missing-file'))),print(str('ran'))
  ],[],UNIT,io);
  build('io',[s('trap',{ text:str('wrong entry') })],[run],{ test:true,tests:[{ name:'file',fn:run.id }] })
    ({ stdout:'no file\nran\n' });
});

test('folders list names in byte order, append creates and keeps bytes, remove only unlinks files', () => {
  const io = ioError(), name = dir+'folder-'+process.pid, path = text(name);
  const file = text(name+'/z'), other = text(name+'/.a'), bad = text(name+'/z\0extra');
  const action = (op,...vs) => built(op,res(UNIT,io),...vs);
  const names = () => attempt(built('list_folder',res(list(STR),io),path));
  const isFile = p => built('is_file',BOOL,p);
  const err = local('err',io), why = local('why',STR,'view');
  const failed = otherwise(action('remove_file',bad),null,[
    s('switch',{ on:get(err),take:false,arms:[
      { tests:[{ variant:2 }],binds:[{ local:why,field:1 }],body:[check(built('Str.is_empty',BOOL,get(why)),bool(false))] },
      { tests:[{ any:true }],binds:[],body:[s('trap',{ text:str('wrong error') })] }
    ] })
  ],err);
  build('folders',[
    drop(attempt(action('make_folder',path))),drop(attempt(action('make_folder',path))),
    check(isFile(path),bool(false)),check(names(),array(STR)),
    drop(attempt(action('append_file',file,text('one\0')))),
    drop(attempt(action('append_file',file,text('two')))),
    drop(attempt(action('write_file',other,str('')))),
    check(names(),array(STR,str('.a'),str('z'))),check(isFile(bad),bool(false)),
    drop(failed),check(isFile(file),bool(true)),
    check(attempt(built('read_file',res(STR,io),file)),str('one\0two')),
    drop(attempt(action('remove_file',file))),drop(attempt(action('remove_file',other))),
    check(isFile(file),bool(false)),drop(action('remove_file',path)),check(names(),array(STR))
  ],[],{ err:io })();
  rmdirSync(name);
});

test('programs share output, receive exact arguments and return exit codes', () => {
  const io = ioError();
  const run = (name,...vs) => built('run',res(INT,io),text(name),array(STR,...vs.map(str)));
  const env = name => built('env',opt(STR),text(name));
  build('run',[
    check(env('MAGIC_SEED'),some(str('123'))),check(env('MAGIC_SEED\0'),none(STR)),
    print(str('first')),check(attempt(run('printf','%s|%s\\n','a b','$HOME;*')),int(0)),
    check(attempt(run('/usr/bin/false')),int(1)),
    check(otherwise(run('printf','a\0b'),int(-1)),int(-1)),
    check(otherwise(run(dir+'missing-command'),int(-2)),int(-2))
  ],[],{ err:io })({ stdout:'first\na b|$HOME;*\n' });
});

test('push_char encodes the limits of each UTF-8 width', () => {
  const codes = [0,127,128,2047,2048,0xd7ff,0xe000,0xffff,0x10000,0x10ffff];
  const out = local('out',STR);
  build('utf8',[
    letIn(out,str('a')),...codes.map(c => change('Str.push_char',mut(get(out)),int(c))),
    check(get(out),str('a'+String.fromCodePoint(...codes)))
  ])();
});

test('traps flush output, carry source positions and exit 70', () => {
  const n = local('number',INT), out = local('text',STR);
  const bad = [
    ...[-1,0xd800,0xdfff,0x110000].map(c =>
      [change('Str.push_char',mut(get(out)),int(c)),'invalid Unicode code point']),
    [s('trap',{ text:text('ouch') }),'ouch'],
    [check(int(1),int(2)),'assertion failed: a == b\n  left: 1\n  right: 2'],
    [drop(index(array(INT,int(1),int(2),int(3)),int(5))),'index 5 is past the end of a list of 3'],
    [drop(index(e('maplit',map(INT,STR),{ items:[] }),int(2))),'missing map key'],
    [drop(bin('/',int(-9223372036854775808n),int(-1))),'integer overflow'],
    [drop(bin('%',int(4),int(0))),'division by zero'],
    [drop(bin('<<',int(2),int(64))),'shift out of range'],
    [drop(bin('+',int(127,num('I8')),int(1,num('I8')))),'integer overflow'],
    [drop(e('conv',INT,{ of:float(NaN),wrap:false })),'conversion out of range'],
    [drop(built('List.filled',list(INT),int(9223372036854775807n),int(1))),'out of memory']
  ];
  const run = build('trap',[
    print(str('before')),
    letIn(out,str('')),
    letIn(n,otherwise(built('Str.to_int',opt(INT),built('read_all',STR)),int(-1))),
    ...bad.map(([stmt],i) => s('if',{ cond:eq(get(n),int(i)),then:[stmt],else:[] }))
  ]);
  bad.forEach(([,why],i) => run({ input:String(i),status:70,stdout:'before\n',stderr:`trapped: ${why}\n  at shop.magic:12\n` }));
});

test('borrowed fallbacks keep fresh parents through nested calls and loops', () => {
  const empty = local('empty',list(STR));
  const borrowed = () => view(built('List.first',opt(STR),get(empty)));
  const fallback = () => otherwise(borrowed(),view(built('Str.trim',STR,text(' hello '))));
  const item = local('item',U8,'view');
  const src = array(STR,text('one'),text('two'));
  const chain = view(built('List.last',opt(STR),slice(src,int(1),int(2))));
  const val = local('value',STR,'view');
  build('borrow',[
    letIn(empty,array(STR)),print(fallback()),
    s('each',{ local:item,over:fallback(),body:[print(get(item))] }),
    s('iflet',{ local:val,of:chain,then:[print(get(val))],else:[] })
  ])({ stdout:'hello\n104\n101\n108\n108\n111\ntwo\n' });
});

test('large plain records, structured map keys and boxed enum payloads', () => {
  const t = struct('Coordinates');
  t.fields = ['x','y','z'].map(name => member(name,INT));
  const k = local('point',t,'own'), pos = make(t,int(1),int(2),int(3));
  const update = fun('update',[set(field(get(k),0),int(9)),ret(get(k))],[k],t);
  const m = map(t,STR), data = local('places',m);
  const tree = enumeration('Tree');
  tree.variants = [
    { name:'End',fields:[] },
    { name:'Branch',fields:[member('leaf',tree,true),member('label',STR)] },
    { name:'Link',fields:[member('child',opt(tree),true)] }
  ];
  const node = local('node',tree,'own',true), child = local('child',tree);
  build('records',[
    letIn(data,e('maplit',m,{ items:[[pos,text('here')]] })),print(index(get(data),pos)),
    print(call(update,take(pos))),
    check(copy(variant(tree,2,none(tree))),variant(tree,2,none(tree))),
    letIn(node,variant(tree,1,variant(tree,0),text('discarded'))),check(copy(get(node)),get(node)),
    s('switch',{ take:true,on:move(get(node)),arms:[
      { tests:[{ variant:1 }],binds:[{ local:child,field:0 }],body:[print(get(child))] },
      { tests:[{ any:true }],binds:[],body:[] }
    ] })
  ],[update])({ stdout:'here\nCoordinates(x: 9, y: 2, z: 3)\nEnd\n' });
});

test('embedded zero in extern string traps before the call', () => {
  build('extern-zero',[drop(e('extern',num('I32'),{ name:'atoi',args:args([str('1\0')]) }))])
    ({ status:70,stderr:'trapped: zero byte in C string\n  at shop.magic:12\n' });
});

test('a live allocation at normal exit reports its count', () => {
  const main = fun('main',[drop(e('extern',UNIT,{ name:'lost',args:[] }))]);
  const c = emit({ types:[],fns:[main],main:main.id },{ leaks:true });
  const leak = 'void *volatile held; void lost(void) { held = m_alloc(NULL, 1, 1, m_runtime); }\n';
  compile('leaked',c+leak)({ status:71,stderr:'leaked 1\n' });
});
