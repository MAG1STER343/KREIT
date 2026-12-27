// Local browser smoke with a synthetic API. Never contacts Discord, bot or hosted KREIT.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const pub = path.resolve(__dirname, "..", "public");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "kreit-ui-"));
console.log("Artifacts:", out);
const tempProfile = path.join(out, "chrome");
fs.mkdirSync(tempProfile);
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
const types = {".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"application/javascript; charset=utf-8",".png":"image/png",".svg":"image/svg+xml"};
const users = ["987654321012345678","987654321012345679","987654321012345680","987654321012345681"].map((user_id,i) => ({
    user_id, username: "test_user_" + i, display_name: ["Chrome","Frost","Neon","Archive"][i],
    avatar_url:"/assets/server_icon.png", gen_number:"0.00" + (168+i), gen_color:"silver",
    gen_color_value: 0xbcd7ee, factor: 83-i*7, coins: 12000-i*2000, stars: 60-i*8,
    level: 18-i, experience: 2222, voice_minutes: 360+i*15, registered:true,
    site_username:"test_"+i, discord_roles:["Test role"], all_presents:[{name:"Mock gift"}],
    equipped_presents:[{name:"Mock gift", price_usdf:2}], skins:[{skin_name:"Mock | Skin"}]
}));
let online = true, networkFailure = false;
let loginBodies = [], purchaseRequests = [];
const server = http.createServer(async(req,res)=>{
    const url=new URL(req.url,"http://localhost"), p=url.pathname;
    if (p.startsWith("/api/")) {
        res.setHeader("content-type","application/json");
        const send=(obj,status=200)=>{res.statusCode=status;res.end(JSON.stringify(obj));};
        if(p==="/api/sync"){
            if (networkFailure) return send({error:"mock unavailable"},503);
            return send({bot_online:online,is_cached:!online,users,last_sync:Date.now(),stats:{total_users:4,total_coins:38250,total_stars:194,total_voice_minutes:1575},
                leaderboard:Object.fromEntries(["coins","stars","factor","level","voice"].map(key=>[key,users])),
                market:[{item_name:"GEN 0.00723",price:100,seller_name:"Fixture only"}]});
        }
        if(p==="/api/news")return send({items:[{author:"GENY NETWORK",created_at:"2026-12-27T12:00:00Z",content:"Тестовый выпуск новостей. Это локальная демонстрация интерфейса, не настоящий Discord."}]});
        if(p==="/api/login" && req.method==="POST"){
            let body="";for await(const chunk of req)body+=chunk;
            loginBodies.push(JSON.parse(body));
            return send({success:true,token:"synthetic-token",user:users[0]});
        }
        if(p==="/api/shop" && req.method==="GET")return send({gen:[{id:"mock-gen",name:"Mock GEN",description:"Демонстрационный товар",prices:{"G.COIN":1000}}],roles:[{id:"mock-role",name:"Mock role",prices:{"STARS":4}}],presents:[{id:"mock-present",name:"Mock gift",prices:{"STARS":2}}]});
        if(req.method==="POST"){purchaseRequests.push(p);return send({error:"Purchase disabled in UI tests"},403);}
        return send({error:"Mock route not found"},404);
    }
    const file=path.resolve(pub,"."+decodeURIComponent(p==="/" ? "/index.html":p));
    if(file!==pub && !file.startsWith(pub+path.sep)){res.statusCode=403;res.end();return;}
    try{res.setHeader("content-type",types[path.extname(file)]||"application/octet-stream");res.end(fs.readFileSync(file));}
    catch{res.statusCode=404;res.end("Not Found");}
});
let child, socket;
async function main(){
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const origin="http://127.0.0.1:"+server.address().port;
    const mobileOnly = process.env.KREIT_TEST_MOBILE_ONLY === "1";
    const chrome=process.env.CHROME_PATH || [
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
    ].find(fs.existsSync);
    if(!chrome)throw new Error("Chrome/Edge not found; set CHROME_PATH");
    console.log("Launching",chrome,origin);
    child=spawn(chrome,["--headless=new","--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-extensions",
        "--disable-sync","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--remote-debugging-port=0","--remote-allow-origins=*",
        "--user-data-dir="+tempProfile,"--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","about:blank"],
        {windowsHide:true,stdio:"ignore"});
    const portFile=path.join(tempProfile,"DevToolsActivePort");
    const until=async (fn, desc)=>{for(let i=0;i<160;i++){const result=await fn();if(result)return result;await sleep(100);}throw new Error("Timeout: "+desc);};
    await until(()=>fs.existsSync(portFile),"Chrome debugger");
    console.log("Debugger ready");
    const port=fs.readFileSync(portFile,"utf8").split("\n")[0].trim();
    const targets=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
    console.log("Found targets",targets.length);
    socket=new WebSocket(targets.find(t=>t.type==="page").webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
    console.log("CDP connected");
    let seq=0;const pending=new Map(), pageErrors=[];
    socket.addEventListener("message",event=>{
        const m=JSON.parse(event.data);
        if(m.id&&pending.has(m.id)){const [resolve,reject]=pending.get(m.id);pending.delete(m.id);m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);}
        if(m.method==="Runtime.exceptionThrown")pageErrors.push(m.params.exceptionDetails.text+" "+(m.params.exceptionDetails.exception?.description||""));
    });
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{
        const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(new Error("CDP timeout: "+method+" "+String(params.expression||"").slice(0,120)));},method==="Page.captureScreenshot"?30000:20000); pending.set(id,[(v)=>{clearTimeout(timer);resolve(v);},(e)=>{clearTimeout(timer);reject(e);}]);socket.send(JSON.stringify({id,method,params}));
    });
    const evalJs=async(expression)=>{const r=await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value;};
    const waitPage=(expression,desc)=>until(()=>evalJs(expression),desc);
    const viewport=(width,height,mobile=false)=>cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile,screenWidth:width,screenHeight:height});
    const snap=async name=>{const shot=await cdp("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,name+".png"),Buffer.from(shot.data,"base64"));};
    await cdp("Page.enable");await cdp("Runtime.enable");await cdp("Network.enable");
    await cdp("Network.setBlockedURLs",{urls:["https://*","http://127.0.0.1:5055/*"]});
    const forceFallback = process.env.KREIT_TEST_FALLBACK === "1";
    if (forceFallback) {
        await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){if(t==='webgl'||t==='webgl2')return null;return original.call(this,t,...a);};"});
        await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    }
    await viewport(mobileOnly?390:1440,mobileOnly?844:900,mobileOnly);
    console.log("Navigate desktop");
    await cdp("Page.navigate",{url:origin});
    await waitPage("document.querySelectorAll('#podium-section [data-user-id]').length===3 && document.querySelector('#bot-status-badge').classList.contains('online')","initial API fixture");
    console.log("Mock data ready");
    if (mobileOnly) {
        const mobile=await evalJs("({width:innerWidth,scroll:document.documentElement.scrollWidth,nav:document.querySelector('.site-masthead').getBoundingClientRect().height,hero:document.querySelector('.portal-hero').getBoundingClientRect().width,mode:document.querySelector('.chain-stage').dataset.motion||'fallback'})");
        assert.equal(mobile.width,390);assert.ok(mobile.scroll<=390);assert.ok(mobile.nav<170);assert.ok(mobile.hero<=390);
        console.log("Mobile layout",mobile);
        const navChecks=await evalJs("(function(){const app=document.querySelector('.app-container'),out=[];for(const t of ['users','market','leaderboard']){document.querySelector('[data-kreit-view='+t+']').click();out.push([t,app.dataset.activeView,document.querySelector('.view-section.active').id]);}for(const t of ['profile','shop','case','kreit']){document.querySelector('[data-tab='+t+']').click();out.push([t,app.dataset.activeTab,document.querySelector('.view-section.active').id]);}return out;})()");
        assert.ok(navChecks.every(x=>x[0]===x[1]));console.log("Mobile all tabs",navChecks);
        await snap("mobile-390");
        console.log(JSON.stringify({status:"PASS",mobile,navChecks,screenshots:out,purchases:0}));
        return;
    }

    const webgl = forceFallback ? false : await until(()=>evalJs("document.querySelector('.chain-stage.webgl-ready') !== null"),"real WebGL shader/mesh");
    if (!forceFallback) assert.equal(webgl,true);
    const geometry=await evalJs("({width:innerWidth,scroll:document.documentElement.scrollWidth,canvas:document.getElementById('chain-canvas').width,tabs:document.querySelector('.tab-box-wrapper').getBoundingClientRect().top})");
    assert.equal(geometry.width,1440);assert.ok(geometry.scroll<=1440);if (!forceFallback) assert.ok(geometry.canvas>200);assert.ok(geometry.tabs<100);
    await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await sleep(250);
    if (!forceFallback) await snap("desktop-1440");
    console.log("Desktop captured",geometry);
    // Exact adjacent 64-bit IDs (number coercion would collapse these into one).
    await evalJs("document.querySelector('[data-user-id=\"987654321012345679\"]').click()");
    await waitPage("document.getElementById('user-profile-modal').classList.contains('active')","exact snowflake profile");
    assert.equal(await evalJs("document.getElementById('modal-username').innerText"),"Frost");
    await evalJs("window.KREIT.closeUserModal()");
    console.log("Exact ID profile OK");
    const tab=async(t)=>{await evalJs("document.querySelector('[data-tab=\""+t+"\"]').click()");await waitPage("document.querySelector('.app-container').dataset.activeTab==="+JSON.stringify(t),"tab "+t);};
    const sub=async(t)=>{await evalJs("document.querySelector('[data-kreit-view=\""+t+"\"]').click()");await waitPage("document.querySelector('.app-container').dataset.activeView==="+JSON.stringify(t),"subtab "+t);};
    for(const t of ["users","market","leaderboard"])await sub(t);
    for(const t of ["profile","shop","case","kreit"])await tab(t);
    console.log("All desktop tabs OK");
    await evalJs("document.getElementById('btn-open-login').click()");
    await waitPage("document.getElementById('login-modal').classList.contains('active')","login modal");
    await evalJs("document.getElementById('login-username-input').value='mock';document.getElementById('login-password-input').value='1234';document.getElementById('login-form').requestSubmit()");
    await waitPage("document.getElementById('btn-open-login').classList.contains('logged-in')","mock login");
    const persisted=await evalJs("JSON.parse(localStorage.getItem('kreit_auth_user')).user_id");
    assert.equal(persisted,users[0].user_id);assert.equal(typeof persisted,"string");
    assert.equal(loginBodies.length,1);
    await tab("profile");assert.equal(await evalJs("getComputedStyle(document.getElementById('profile-auth-content')).display"),"block");
    await tab("shop");await waitPage("document.querySelectorAll('.store-product-card').length===3","mock shop/gifts");
    console.log("Mock login and catalog OK");
    if (!forceFallback) await snap("shop-1440");
    await tab("case");assert.equal(await evalJs("document.getElementById('btn-open-case').disabled"),false);
    // Network failure fails closed without fake-online or direct localhost fallback.
    networkFailure=true;
    await waitPage("document.querySelector('#bot-status-badge').classList.contains('offline')","offline after failed request");
    assert.equal(await evalJs("document.getElementById('btn-open-case').disabled"),true);
    networkFailure=false;
    await waitPage("document.querySelector('#bot-status-badge').classList.contains('online')","reconnect");
    console.log("Offline/reconnect OK");
    await evalJs("localStorage.clear();");
    await viewport(390,844,true);
    await cdp("Page.reload",{ignoreCache:true});
    await waitPage((forceFallback ? "" : "document.querySelector('.chain-stage.webgl-ready')!==null && ") + "document.querySelector('#bot-status-badge').classList.contains('online')","mobile startup");
    const mobile=await evalJs("({width:innerWidth,scroll:document.documentElement.scrollWidth,nav:document.querySelector('.site-masthead').getBoundingClientRect().height,hero:document.querySelector('.portal-hero').getBoundingClientRect().width})");
    assert.equal(mobile.width,390); assert.ok(mobile.scroll<=390); assert.ok(mobile.nav<170); assert.ok(mobile.hero<=390);
    console.log("Mobile geometry",mobile);
    await snap("mobile-390");
    await sub("users");await snap("mobile-users-390");
    for(const t of ["profile","shop","case","kreit"])await tab(t);
    await sub("leaderboard");
    await evalJs("window.scrollTo({top:10000,behavior:'instant'})");
    await sleep(200);
    assert.ok(await evalJs("document.querySelector('.site-masthead').getBoundingClientRect().top")<35);
    await cdp("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await evalJs("window.scrollTo(0,0)");
    assert.equal(await evalJs("matchMedia('(prefers-reduced-motion: reduce)').matches"),true);
    await snap("mobile-reduced");
    // Graceful no-WebGL fallback; still has SVG decor and functional app.
    await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){if(t==='webgl'||t==='webgl2')return null;return original.call(this,t,...a);};"});
    await cdp("Page.reload",{ignoreCache:true});
    await waitPage("document.querySelector('#bot-status-badge').classList.contains('online')","fallback startup");
    assert.equal(await evalJs("document.querySelector('.chain-stage').classList.contains('webgl-ready')"),false);
    assert.equal(await evalJs("getComputedStyle(document.querySelector('.chain-fallback')).opacity"),"0.95");
    await snap("mobile-fallback");
    assert.equal(purchaseRequests.length,0);
    assert.deepEqual(pageErrors,[]);
    console.log(JSON.stringify({status:"PASS",webgl,desktop:geometry,mobile,exactSnowflake:persisted,purchases:purchaseRequests.length,screenshots:out,checks:"all tabs, login, exact adjacent IDs, offline/reconnect, mobile sticky, reduced motion, SVG fallback"}));
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
    if(socket)socket.close(); if(child)child.kill(); server.close();
});
