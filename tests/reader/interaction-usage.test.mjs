import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { addedSources, firstUsageDays, previousCall, recordedUsage, usageMembers, usageSummary, usageQuestionGroups, withRecordedTrims } from "../../lib/interaction-usage.mjs";
import { tokenLinesOf } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { createUsageReading } from "../../web/usage-reading.mjs";
import { journalPreviousCall, modelRequestKey, previousCallAt, previousCallReading, recoveredUsageStamp, responseProgress, withAnswer, retainedReceiptContext, retainedUsage, retainToolTokens, retainUsageReceipt, revisitsUsage, toolTokenReadings, usageMatcherEvents } from "../../lib/usage-receipts.mjs";
import { retainInteractionModelMetadata } from "../../lib/interaction-model.mjs";
import { qualifiedResultPaths } from "../../lib/history.mjs";
import { indexedUsage, indexedTurnChange, readUsageIndex } from "../../lib/copilot-usage-index.mjs";
import { continuingUsageContext, extendsExchange, retainEvent } from "../../lib/collector.mjs";

test("Analyze attributes a multi-day interaction once but keeps its later calls inside View by day",()=>{
    const {usageCalendar} = createUsageReading({firstUsageDays});
    const list = [{scenarioId:"a",origin:"one",usage:{total:40}},{scenarioId:"b",origin:"one",usage:{total:40}},
        {scenarioId:"c",origin:"two",usage:{total:0}},{scenarioId:"d",origin:"three",usage:null}];
    const calendar=usageCalendar(list,[
        {scenarioId:"a",startedAt:"2026-10-17"},{scenarioId:"b",startedAt:"2026-10-14"},
        {scenarioId:"a",startedAt:"2026-10-15"},{scenarioId:"c",startedAt:"2026-10-15"},{scenarioId:"d",startedAt:"2026-10-15"},
        {scenarioId:"out-of-scope",startedAt:"2026-10-20"},
    ],s=>s.origin,v=>v);
    assert.deepEqual(calendar,{range:{from:"2026-10-14",to:"2026-10-17"},days:[
        {date:"2026-10-17",total:0,metered:0,eligible:0,active:1,activeMetered:1},
        {date:"2026-10-15",total:0,metered:1,eligible:2,active:3,activeMetered:2},{date:"2026-10-14",total:40,metered:1,eligible:1,active:1,activeMetered:1},
    ]});
});

test("a tool operation needs its own original completion and a consistent provider meter", () => {
    const start = {id:"s",type:"tool.execution_start",timestamp:"2026-10-01T00:00:00Z",data:{toolCallId:"c",toolName:"workiq-fetch"}};
    const usage = {model:"tool/model",requestId:"op",totalTokens:0,quotaSnapshots:{private:true}};
    const end = {id:"e",type:"tool.execution_complete",timestamp:"2026-10-01T00:00:01Z",data:{toolCallId:"c",success:false,toolUsage:usage}};
    assert.ok(qualifiedResultPaths([end],[start],new Set(),true).has(end),"a failed call need not return text to have a meter");
    for (const prior of [[],[start,start],[{...start,ephemeral:true}],[{...start,agentId:"other"}]])
        assert.equal(qualifiedResultPaths([end],prior,new Set(),true).size,0);
    const read = u => retainToolTokens({...end,data:{...end.data,toolUsage:u}},"src");
    const meter = read(usage);
    assert.deepEqual(meter,{operationRef:meter.operationRef,input:null,output:null,total:0});
    assert.match(meter.operationRef,/^[a-f0-9]{64}$/);
    assert.equal(meter.operationRef, createHash("sha256").update("tool-usage:op").digest("hex"), "Previously saved operation digests stay comparable");
    for (const invalid of ["q7/a+v4=\nend", "ghp_" + "x".repeat(36), "a".repeat(4097)]) {
        assert.equal(read({...usage,requestId:invalid}),null);
        assert.equal(read({...usage,accounting:{sourceSessionId:"src",usageId:invalid,sequence:1}}),null);
    }
    for (const u of [{...usage,outputTokens:1},{...usage,totalTokens:3,inputTokens:1,outputTokens:1},
        {...usage,inputTokens:-1},{...usage,accounting:{sourceSessionId:"other",usageId:"u",sequence:1}},
        {model:"tool/model",requestId:"op"},{...usage,requestId:undefined}]) assert.equal(read(u),null);
    assert.equal(retainToolTokens({...end,checkpoint:true},"src"),null);
    assert.deepEqual(read({...usage,totalTokens:undefined,inputTokens:2,outputTokens:9}),
        {...meter,input:2,output:9,total:11});
});

test("reused tool-operation receipts cannot meter two separate invocations", () => {
    const receipt = {operationRef:"a".repeat(64),input:0,output:4,total:4};
    const call = {tool:"workiq-fetch",toolCallId:"call1",startEventId:"s1",completionEventId:"end1",toolTokenReceipt:receipt};
    const other = {...call,toolCallId:"retry",startEventId:"s2",completionEventId:"end2"};
    const record = calls => ({sourceHost:"copilot-app",sourceSessionId:"s",toolCalls:calls});
    assert.equal(toolTokenReadings([record([call,other])]).size,0);
    assert.equal(toolTokenReadings([record([call,{...call,toolTokenReceipt:{...receipt,total:3,output:3}}])]).size,0);
    const separate = {...other,toolTokenReceipt:{...receipt,operationRef:"b".repeat(64)}};
    assert.deepEqual(toolTokenReadings([record([call,separate])]).get(separate),{input:0,output:4,total:4});
});

test("an initiator label does not override a delegated or nested model call", () => {
    const usage = {apiCallId:"root-call",model:"gpt-4.1",initiator:"agent",inputTokens:100,outputTokens:5};
    const receipt = (extra = {}, envelope = {}) => retainUsageReceipt({type:"session.usage_record",data:{usage:{...usage,...extra}},...envelope});
    for (const initiator of ["sub-agent","mcp-sampling","unknown"]) assert.equal(receipt({initiator}).data.tokens,null);
    for (const extra of [{interactionType:"conversation-subagent"}, {interactionType:"conversation-compaction"},
        {interactionType:"conversation-background"}, {parentToolCallId:"parent"}, {fusion:{}}]) assert.equal(receipt(extra).data.tokens,null);
    assert.equal(receipt({}, {agentId:"nested"}).data.tokens,null);
});

test("pending request-only metering excludes rival run, message, request and delegated claims", () => {
    const p = { id:"prompt", type:"user.message", timestamp:"2026-10-29T12:00:00Z", data:{ wireUsageOrigin:"run", messageId:"msg" } };
    const a = { id:"response", type:"assistant.message", data:{ wireUsageOrigin:"run", originatingMessageId:"msg", wireOriginalModel:{ apiCallId:"api" } } };
    const r = { id:"receipt", type:"session.usage_record", data:{ apiCallId:"api" } };
    const record = { sourceSessionId:"s", userPrompt:{ sourceEventId:p.id, sourceTimestamp:p.timestamp }, toolCalls:[{ startEventId:"tool" }] };
    const kept = (events, target = record) => retainedReceiptContext([...events,r],[target],"s").includes(r);
    assert.equal(kept([p,a]), true);
    const root = { ...p, data: { ...p.data, wireDelivery:"idle" } };
    const steer = { ...p, id:"follow", data:{ wireUsageOrigin:"run", wireDelivery:"steering", messageId:"follow" } };
    assert.equal(kept([root,a,steer]), true);
    const separate = { ...record, userPrompt:{ sourceEventId:steer.id, sourceTimestamp:steer.timestamp } };
    assert.equal(retainedReceiptContext([root,a,steer,r],[record,separate],"s").includes(r),false);
    for (const boundary of [{ type:"wire.history_gap" },{ type:"session.shutdown" },{ ...p, id:"other", data:{} }]) {
        assert.equal(kept([root,a,boundary,steer]), false, "A later steering message cannot reclaim a prior run across a boundary");
    }
    for (const events of [[p,a,{ ...p,id:"other",data:{ ...p.data,messageId:"other" } }],
        [p,a,{ ...a,id:"rival",data:{ ...a.data,wireUsageOrigin:"different" } }],
        [p,{ ...a,data:{ ...a.data,originatingMessageId:"different" } }],
        [p,{ ...a,agentId:"delegate" }], [{ ...p,data:{ ...p.data,wireUsageExcluded:true } },a]]) {
        assert.equal(kept(events), false);
    }
    assert.equal(kept([p,a],{ ...record,sourceSessionId:"other" }), false);
    assert.equal(kept([p,a],{ ...record,assessmentMembershipPruned:true }), false);
});

function sharedRun() {
    let ordinal = 0;
    const e = (id, type, data) => ({ id, type, timestamp:new Date(1700000000000 + ordinal++).toISOString(), data });
    const receipt = (id, input) => e(`receipt-${id}`, "session.usage_record",
        { apiCallId:id, origin:"shared", model:"example", tokens:{input,freshInput:null,cacheRead:null,cacheWrite:null,output:1} });
    const records = [], events = [];
    for (const n of [1,2]) {
        const prompt = e(`prompt-${n}`, "user.message", {messageId:`message-${n}`,wireUsageOrigin:"shared"});
        records.push({sourceSessionId:"source",userPrompt:{sourceEventId:prompt.id,sourceTimestamp:prompt.timestamp},
            toolCalls:[{startEventId:`start-${n}`,toolCallId:`tool-${n}`}]});
        const response = (id, api, extra) => e(id, "assistant.message", {wireUsageOrigin:"shared",
            originatingMessageId:`message-${n}`,turnId:`turn-${n}`,wireOriginalModel:{apiCallId:api,model:"example"},...extra});
        events.push(prompt, response(`request-${n}`,`request-api-${n}`,{hasToolRequests:true,wireToolRequestIds:[`tool-${n}`]}),
            e(`start-${n}`,"tool.execution_start",{toolCallId:`tool-${n}`}),receipt(`request-api-${n}`,10*n),
            response(`answer-${n}`,`answer-api-${n}`,{finalAnswer:true}),receipt(`answer-api-${n}`,20*n),
            e(`end-${n}`,"assistant.turn_end",{turnId:`turn-${n}`}));
    }
    return {events,records};
}

test("a reused telemetry run can meter two independently closed exact-message request sets", () => {
    const {events,records} = sharedRun(), before = structuredClone(events);
    const first = retainedUsage(events,records[0],false), second = retainedUsage(events,records[1],false);
    assert.deepEqual(first?.map(r=>r.apiCallId),["request-api-1","answer-api-1"]);
    assert.deepEqual(second?.map(r=>r.apiCallId),["request-api-2","answer-api-2"]);
    assert.deepEqual([recordedUsage(first).total,recordedUsage(second).total],[32,62]);
    assert.deepEqual(first[0].linkedToolStarts,["start-1"]);
    assert.deepEqual(second[0].linkedToolStarts,["start-2"]);
    assert.deepEqual(events,before,"The shared original claim is preserved, not deleted to force a match");
});

test("independent-message metering never bypasses ambiguous ownership, privacy, partial receipts or closure", () => {
    for (const change of [r => { r.id += "-different"; }, r => { r.timestamp = new Date(Date.parse(r.timestamp) + 1).toISOString(); },
        r => { r.data.tokens.output++; }]) {
        const { events, records } = sharedRun(), first = events.find(e => e.id === "receipt-request-api-1");
        first.data.origin = null;
        const copy = structuredClone(first); change(copy);
        events.splice(events.findIndex(e => e.id === "start-2") + 1, 0, copy);
        assert.equal(retainedUsage(events, records[1], false), null, "A lookalike receipt is not a replay of the earlier original");
    }
    const cases = [
        events => { delete events.find(e=>e.id==="answer-1").data.originatingMessageId; },
        events => { events.find(e=>e.id==="answer-2").data.wireOriginalModel.apiCallId="answer-api-1"; },
        events => { events.find(e=>e.id==="answer-2").agentId="nested"; },
        events => { events.find(e=>e.id==="prompt-2").data.wirePromptCapture={reason:"credential-excluded"}; },
        events => { events.find(e=>e.id==="receipt-answer-api-1").data.origin="different"; },
        events => { events.find(e=>e.id==="receipt-answer-api-1").data.accounting={source:"another-source"}; },
        events => { events.push({...events.find(e=>e.id==="receipt-answer-api-2"),id:"run-only",data:{
            apiCallId:"unowned",origin:"shared",model:"example",tokens:{input:1,output:1}}}); },
        events => { events.splice(events.findIndex(e=>e.id==="receipt-answer-api-1"),1); },
        events => { events.find(e=>e.id==="answer-1").data.finalAnswer=false; events.splice(events.findIndex(e=>e.id==="prompt-2")); },
        events => { events.splice(3,0,{id:"delegate",type:"subagent.started",data:{}}); },
        events => { events.find(e=>e.id==="answer-2").data.wireToolRequestIds=["tool-1"]; },
    ];
    for (const change of cases) {
        const {events,records} = sharedRun();
        change(events);
        let refusal;
        assert.equal(retainedUsage(events,records[0],false,reason=>{refusal=reason;return null;}),null);
        assert.ok(refusal,"An incomplete or conflicting original must retain an explicit refusal");
    }
});

test("opaque request keys match old assistant metadata without admitting raw digest lookalikes or credentials", () => {
    const raw = "ab/+".repeat(124) + "xy==", key = modelRequestKey({apiCallId:raw});
    const project = apiCallId => retainInteractionModelMetadata({data:{apiCallId}});
    const receipt = apiCallId => retainUsageReceipt({type:"session.usage_record",data:{usage:{
        apiCallId, model:"example", inputTokens:2, outputTokens:1, accounting:{usageId:apiCallId},
    }}})?.data;
    const incoming = project(raw);
    assert.equal(incoming.apiCallId,null); assert.match(incoming.apiCallRef,/^![a-f0-9]{64}$/);
    assert.equal(modelRequestKey(incoming),key);
    assert.equal(receipt(raw).apiCallId,key); assert.equal(receipt(raw).accounting.id,key);
    assert.notEqual(receipt(raw.replace("xy==","yx==")).apiCallId,key);
    for (const invalid of [key,"A".repeat(513),"ghp_"+"x".repeat(36),raw+"\u0000"])
        assert.equal(receipt(invalid),undefined);
    assert.equal(modelRequestKey(project(key)),null);
    assert.equal(modelRequestKey({apiCallId:"a",apiCallRef:key}),null);
});

test("longer base64 provider request IDs join model and receipt sides without admitting malformed or rival keys", () => {
    const long = (seed, pad = "") => (seed.repeat(129)).slice(0, 516 - pad.length) + pad;
    const raw = long("Qz9+"), rival = long("Qz9/");
    const project = apiCallId => ({version:1,model:"example",modelStatus:"recorded",originatingMessageId:"message",
        ...retainInteractionModelMetadata({data:{apiCallId,model:"example"}})});
    const receipt = (id, apiCallId, input) => ({...retainUsageReceipt({id,type:"session.usage_record",timestamp:new Date(1700000000000+input).toISOString(),
        data:{usage:{apiCallId,model:"example",inputTokens:input,outputTokens:1,accounting:{usageId:apiCallId}}}})});
    let ordinal = 0;
    const e = (id, type, data) => ({id,type,timestamp:new Date(1700000000000 + ordinal++).toISOString(),data});
    const prompt = e("prompt","user.message",{messageId:"message",wireUsageOrigin:"run"});
    const events = [prompt,
        e("request","assistant.message",{wireUsageOrigin:"run",originatingMessageId:"message",turnId:"turn",
            hasToolRequests:true,wireToolRequestIds:["tool"],wireOriginalModel:project(raw)}),
        e("start","tool.execution_start",{toolCallId:"tool"}), receipt("receipt-request",raw,10),
        e("answer","assistant.message",{wireUsageOrigin:"run",originatingMessageId:"message",turnId:"turn",
            finalAnswer:true,wireOriginalModel:project("short-answer-id")}), receipt("receipt-answer","short-answer-id",20),
        e("end","assistant.turn_end",{turnId:"turn"})];
    const record = {sourceSessionId:"source",userPrompt:{sourceEventId:prompt.id,sourceTimestamp:prompt.timestamp},
        toolCalls:[{startEventId:"start",toolCallId:"tool"}]};
    assert.equal(events[1].data.wireOriginalModel.apiCallId,null);
    assert.equal(events[3].data.apiCallId,events[1].data.wireOriginalModel.apiCallRef);
    assert.equal(events[3].data.accounting.id,events[3].data.apiCallId);
    assert.equal(JSON.stringify(events).includes(raw),false,"The raw opaque ID is not retained");
    assert.equal(recordedUsage(retainedUsage(events,record,false)).total,32);
    const swapped = structuredClone(events);
    swapped[3] = receipt("receipt-request",rival,10);
    let refusal;
    assert.equal(retainedUsage(swapped,record,false,reason=>{refusal=reason;return null;}),null);
    assert.ok(refusal,"A different long ID never stands in for the owned request");
    for (const valid of [long("Qz9-"),long("Qz9+","=="),long("Qz9_").slice(0,515)])
        assert.match(modelRequestKey({apiCallId:valid}),/^![a-f0-9]{64}$/);
    for (const invalid of [long("Qz9+").slice(0,513),long("a+-b"),long("Qz9+").slice(0,514)+"=A",long("Qz9+").slice(0,514)+"=",
        "Qz9+".repeat(1025),long("Qz9-").slice(0,476)+"ghp_"+"x".repeat(36),long("Qz.9")])
        assert.equal(modelRequestKey({apiCallId:invalid}),null);
});

test("model cohorts split multiple calls by recorded model and preserve measured zero", () => {
    const sample = (model, n) => ({model,tokens:{freshInput:n,cacheRead:0,cacheWrite:0,output:0}});
    const member = usage => ({usage,actor:"user",calls:new Map()});
    const mixed = member(recordedUsage([sample("gpt-4.1",12),sample("new-private-model",3)])), zero = member(recordedUsage([sample("gpt-4.1",0)]));
    const {groups,selected} = usageQuestionGroups([mixed,zero,member(null)],"model");
    assert.equal(selected.length,3);
    assert.deepEqual(groups.map(({label,summary:s})=>[label,s.total,s.metered]),[
        ["gpt-4.1",12,2],["new-private-model",3,1],
    ]);
    assert.equal(usageSummary([zero.usage]).total,0);
    assert.equal(usageSummary([null]).total,null);
    const repeated = recordedUsage([sample("gpt-4.1",5),sample("gpt-4.1",7)]);
    const identified = usageSummary(new Map([["mixed",mixed.usage],["repeated",repeated],["zero",zero.usage],["missing",null]]));
    assert.deepEqual(identified.models.map(row=>[row.model,row.total,row.interactions,row.interactionIds]),[
        ["gpt-4.1",24,3,["mixed","repeated","zero"]],["new-private-model",3,1,["mixed"]],
    ]);
});

function steeredRun() {
    let ordinal = 0;
    const e = (id, type, data, extra = {}) => ({ id, type, timestamp:new Date(1700000000000 + 1000 * ordinal++).toISOString(), data, ...extra });
    const reply = (n, extra) => e(`reply-${n}`, "assistant.message", {wireUsageOrigin:"run",originatingMessageId:"root",turnId:`t-${n}`,
        wireOriginalModel:{apiCallId:`api-${n}`,model:"example"},...extra});
    const receipt = n => e(`receipt-${n}`, "session.usage_record", {apiCallId:`api-${n}`,origin:"run",model:"example",
        tokens:{freshInput:10*n,cacheRead:0,cacheWrite:0,output:n}});
    const round = (n, extra) => [e(`start-${n}`,"assistant.turn_start",{turnId:`t-${n}`}), receipt(n), reply(n, extra), e(`end-${n}`,"assistant.turn_end",{turnId:`t-${n}`})];
    const events = [e("prompt","user.message",{content:"Find the notes",messageId:"root",wireUsageOrigin:"run",wireDelivery:"idle"}),
        ...round(1,{hasToolRequests:true,wireToolRequestIds:["tool"]}), e("tool-start","tool.execution_start",{toolCallId:"tool"}),
        e("steer","user.message",{content:"Only this week",messageId:"steer",wireUsageOrigin:"run",wireDelivery:"steering"}),
        ...round(2,{hasToolRequests:true}), ...round(3,{finalAnswer:true})];
    const record = {sourceSessionId:"source",userPrompt:{sourceEventId:"prompt",sourceTimestamp:events[0].timestamp,text:"Find the notes"},
        toolCalls:[{startEventId:"tool-start",toolCallId:"tool"}]};
    return {events,record};
}

test("a steering message continues its interaction, so every model call after it is counted with the root prompt", () => {
    const {events,record} = steeredRun();
    const calls = retainedUsage(events,record,false);
    assert.deepEqual(calls?.map(c=>c.apiCallId),["api-1","api-2","api-3"]);
    assert.equal(recordedUsage(calls).total,66);
    for (const change of [
        events => { events.find(e=>e.id==="steer").data.wireDelivery="idle"; },
        events => { events.find(e=>e.id==="steer").data.wireUsageOrigin="other"; },
        events => { delete events.find(e=>e.id==="steer").data.wireDelivery; },
        events => { events.find(e=>e.id==="steer").agentId="nested"; },
    ]) {
        const run = steeredRun(); change(run.events);
        assert.equal(retainedUsage(run.events,run.record,false),null,"Only a recorded steering delivery into the same run continues it");
    }
});

test("the app's per-call index meters a prompt only when its rows match the journal's own model rounds", () => {
    const {events,record} = steeredRun();
    const journal = events.filter(e => e.type !== "session.usage_record");
    const at = id => new Date(Date.parse(journal.find(e=>e.id===id).timestamp) + 3).toISOString();
    const index = {sessionId:"source",turns:[{turn:0,text:"Find the notes",complete:true}],
        rows:[1,2,3].map(n => ({id:n,turn:0,agent:null,model:"example",input:100*n,output:n,cacheRead:90*n,cacheWrite:0,at:at(`reply-${n}`)}))};
    const calls = indexedUsage(journal,record,index);
    assert.equal(calls.length,3); assert.equal(recordedUsage(calls).total,606);
    assert.ok(calls.every(c => c.source === "copilot-usage-index" && c.tokens.freshInput === c.tokens.output * 10));
    const observerClose = structuredClone(journal);
    observerClose.at(-1).data.wireUsageExcluded = true;
    assert.equal(indexedUsage(observerClose, record, index, why => why), "index-turn-open", "A checkpoint or observer cannot finish the real model round");
    const sameRound = structuredClone(journal);
    const firstReply = sameRound.find(e => e.id === "reply-1"), chunk = { ...structuredClone(firstReply), id: "another-part" };
    sameRound.splice(sameRound.indexOf(firstReply) + 1, 0, chunk);
    assert.deepEqual(indexedUsage(sameRound, record, index), calls, "Another part of the same model request isn't another charge");
    chunk.data.wireOriginalModel.apiCallId = "distinct-call";
    const extra = { ...index.rows[0], id: 4 };
    for (const other of [{ ...extra, agent: "child" }, { ...extra, at: index.rows[1].at }]) {
        assert.equal(indexedUsage(sameRound, record, { ...index, rows: [...index.rows, other] }, why => why), "index-missing-requests",
            "Neither a child charge nor a charge in a different round fills a missing main-model request");
    }
    const repeated = structuredClone(journal), follow = repeated.find(e => e.id === "steer");
    follow.data.content = record.userPrompt.text;
    assert.deepEqual(indexedUsage(repeated, record, index), calls);
    const steerRecord = { ...record, userPrompt: { ...record.userPrompt, sourceEventId: follow.id, sourceTimestamp: follow.timestamp } };
    assert.equal(indexedUsage(repeated, steerRecord, index), null, "A steering copy cannot claim the root's accounting rows");
    follow.data.wireUsageOrigin = "unrelated";
    assert.equal(indexedUsage(repeated, record, index), null, "Equal text and a steering label alone do not prove one turn");
    const refusal = mutate => { const copy = structuredClone(index); mutate(copy); let why; indexedUsage(journal,record,copy,r=>{why=r;return null;}); return why; };
    assert.equal(refusal(i => i.rows.pop()),"index-incomplete","A journal round without an indexed call is not a complete total");
    assert.equal(refusal(i => { i.rows[0].at = journal[0].timestamp; }),"index-incomplete","A row outside the prompt's rounds is not this prompt's");
    assert.equal(refusal(i => i.turns.push({turn:1,text:"Find the notes",complete:true})),"index-prompt-unbound","Repeated prompt text must match occurrence for occurrence");
    assert.equal(refusal(i => i.turns.push({turn:0,text:"Other prompt",complete:true})),"index-prompt-unbound","A turn number claimed by two prompts can't identify which one owns the rows");
    const open = structuredClone(index); open.turns[0].complete = false;
    assert.equal(refusal(i => { i.turns[0].complete = false; }),"index-turn-open","An unanswered last turn may still be running");
    const bounded = [...journal, { id:"next", type:"user.message", timestamp:new Date(1800000000000).toISOString(), data:{ content:"Next", wireDelivery:"idle" } }];
    assert.ok(indexedUsage(bounded,record,open).every(c => c.unfinished),"Once the next prompt begins, its recorded calls count and say it stopped early");
    assert.equal(refusal(i => { i.rows[1].cacheRead = 500; }),"index-invalid-row");
    assert.equal(refusal(i => i.turns.push({turn:1,text:"Unseen later prompt",complete:true})),"index-boundary","An unbounded exchange is not counted");
});

test("the app's turns for steering messages delivered into the run stay with the root prompt's count", () => {
    const {events,record} = steeredRun();
    const journal = events.filter(e => e.type !== "session.usage_record");
    const at = id => new Date(Date.parse(journal.find(e=>e.id===id).timestamp) + 3).toISOString();
    const index = {sessionId:"source",turns:[{turn:0,text:"Find the notes",complete:true},{turn:1,text:"Only this week",complete:true}],
        rows:[1,2,3].map(n => ({id:n,turn:n === 1 ? 0 : 1,agent:null,model:"example",input:100*n,output:n,cacheRead:90*n,cacheWrite:0,at:at(`reply-${n}`)}))};
    const calls = indexedUsage(journal,record,index);
    assert.equal(calls?.length,3,"Every round after the steering message belongs to the root prompt");
    assert.equal(indexedTurnChange(index,{...record,usageCalls:calls}),null,"A total across the root's and its steering turns stays");
    const separate = structuredClone(journal); separate.find(e => e.id === "steer").data.wireDelivery = "idle";
    assert.deepEqual(indexedUsage(separate,record,index)?.map(c => c.indexTurn),[0],"A separate prompt's turn is never absorbed");
});
test("an open exchange with a busy sub-agent keeps the main rounds, so the app's rows still count it, sub-agent calls included", () => {
    let clock = 1700000000000;
    const e = (id, type, data, extra = {}) => ({ id, type, timestamp: new Date(clock += 100).toISOString(), data, ...extra });
    const prompt = e("p", "user.message", { content: "Recap", messageId: "root", wireUsageOrigin: "run", wireDelivery: "idle" });
    const record = { sourceSessionId: "s", userPrompt: { sourceEventId: "p", sourceTimestamp: prompt.timestamp, text: "Recap" }, toolCalls: [{ startEventId: "w", toolCallId: "w" }] };
    const events = [prompt], rows = [];
    const main = n => {
        const start = e(`s${n}`, "assistant.turn_start", { turnId: `t${n}` });
        const reply = e(`r${n}`, "assistant.message", { turnId: `t${n}`, originatingMessageId: "root", wireUsageOrigin: "run", wireOriginalModel: { apiCallId: `api${n}`, model: "m" } });
        events.push(start, reply, e(`z${n}`, "assistant.turn_end", { turnId: `t${n}` }));
        rows.push({ id: rows.length + 1, turn: 0, agent: null, model: "m", input: 100, output: 1, cacheRead: 90, cacheWrite: 0, at: reply.timestamp });
    };
    main(0); events.push(e("task", "tool.execution_start", { toolCallId: "task", toolName: "task" }), e("child", "subagent.started", {}, { agentId: "child" }));
    for (let n = 0; n < 800; n++) {
        events.push(e(`cs${n}`, "assistant.turn_start", { turnId: `c${n}`, parentToolCallId: "task" }, { agentId: "child" }),
            e(`cr${n}`, "assistant.message", { turnId: `c${n}`, wireOriginalModel: { apiCallId: `capi${n}`, model: "s" } }, { agentId: "child" }),
            e(`cu${n}`, "session.usage_record", { apiCallId: `capi${n}`, model: null, tokens: null }, { agentId: "child" }),
            e(`cz${n}`, "assistant.turn_end", { turnId: `c${n}`, parentToolCallId: "task" }, { agentId: "child" }));
        if (n < 15) rows.push({ id: rows.length + 1, turn: 0, agent: "child", model: "s", input: 50, output: 2, cacheRead: 0, cacheWrite: 0, at: events.at(-2).timestamp });
    }
    main(1); main(2);
    const kept = continuingUsageContext(events, [record], "s", { contextEvictions: 0 });
    assert.ok(kept.length < 2000);
    const index = { sessionId: "s", turns: [{ turn: 0, text: "Recap", complete: true }], rows };
    let why; const calls = indexedUsage(usageMatcherEvents(kept), record, index, r => { why = r; return null; });
    assert.equal(calls?.length, 18, why ?? "The main rounds survive compaction");
    assert.equal(calls.filter(c => c.subagent).length, 15, "The sub-agent's model calls stay in the total");
    assert.equal(recordedUsage(calls).total, 3 * 101 + 15 * 52);
});
test("the call before a prompt is the last main-chat charge the log recorded, never one across missing history", () => {
    let clock = 1700000000000;
    const e = (id, type, data) => ({ id, type, timestamp: new Date(clock += 1000).toISOString(), data });
    const charge = (id, tokens) => e(id, "session.usage_record", { apiCallId: id, model: "m", tokens });
    const events = [charge("a", { freshInput: 3, cacheRead: 900, cacheWrite: 97, output: 5 }), charge("child", null),
        e("p", "user.message", { content: "Next" })];
    const record = { userPrompt: { sourceEventId: "p", sourceTimestamp: events[2].timestamp } };
    assert.deepEqual(journalPreviousCall(events, record), { input: 1000, at: events[0].timestamp });
    events.splice(2, 0, { id: "gap", type: "wire.history_gap", timestamp: events[1].timestamp, data: { reason: "context-evicted" } });
    assert.equal(journalPreviousCall(events, record), null);
    events.splice(2, 1, e("round", "assistant.turn_start", { turnId: "t" }));
    assert.deepEqual(journalPreviousCall(events, record), { input: null, unmetered: true, at: events[0].timestamp },
        "A main-chat round after the last receipt may be the real call before: the input can't be measured, and the record says why");
    events.splice(3, 0, charge("empty", { freshInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 }));
    assert.deepEqual(journalPreviousCall(events, record), { input: 1000, at: events[0].timestamp },
        "A receipt with no input closes its round, as reading the log from its start does");
});
test("reading a chat's log from its start finds each prompt's call before it, a chat's start, or nothing it can vouch for", () => {
    const raw = (type, data, extra = {}) => ({ id: type + Math.random(), type, timestamp: "2026-12-02T00:00:00.000Z", data, ...extra });
    const receipt = (input, extra) => raw("session.usage_record", { usage: { apiCallId: "api", model: "m", inputTokens: input, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1 } }, extra);
    const read = events => previousCallAt(events.reduce(previousCallReading, undefined) ?? { last: "start", open: 0 });
    assert.deepEqual(read([raw("session.start", {})]), { input: 0, chatStart: true }, "No model call yet: the prompt starts the conversation");
    assert.equal(read([raw("assistant.message", {})]), null, "A reply without a receipt is a call WIRE can't measure from");
    const round = [raw("assistant.turn_start", {}), raw("assistant.message", {}), receipt(9000)];
    assert.deepEqual(read(round), { input: 9000, at: "2026-12-02T00:00:00.000Z" });
    assert.deepEqual(read([...round, raw("assistant.turn_start", {}, { agentId: "w" }), receipt(70000, { agentId: "w" })]).input, 9000, "Sub-agents keep their own conversations");
    assert.deepEqual(read([...round, raw("assistant.turn_start", {})]), { input: null, unmetered: true, at: "2026-12-02T00:00:00.000Z" }, "A later round without a receipt");
    assert.deepEqual(read([raw("assistant.turn_start", {}), ...round]).input, 9000, "An earlier round that never got a receipt doesn't hide later calls");
    assert.deepEqual(read([...round, raw("assistant.turn_start", {}), receipt(0)]).input, 9000, "A receipt with no input wasn't sent the conversation");
    assert.equal(read([...round, raw("wire.history_gap", {})]), null, "Missing history");
});test("the index reader tells an absent index from one it cannot read", async t => {
    const {DatabaseSync} = await import("node:sqlite"), {mkdtemp,rm} = await import("node:fs/promises"), path = await import("node:path"), os = await import("node:os");
    const dir = await mkdtemp(path.join(os.tmpdir(),"wire-usage-index-")); t.after(() => rm(dir,{recursive:true,force:true}));
    const file = path.join(dir,"session-store.db"), db = new DatabaseSync(file);
    db.exec(`CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT);
        CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, agent_id TEXT, model TEXT, input_tokens INTEGER,
            output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, created_at TEXT);
        INSERT INTO turns VALUES ('s',0,'Hello','Done'); INSERT INTO assistant_usage_events VALUES (1,'s',0,NULL,'m',10,2,4,1,'2026-01-01T00:00:00Z');`);
    db.close();
    const index = readUsageIndex(file,"s");
    assert.deepEqual(index.turns,[{turn:0,text:"Hello",complete:true}]);
    assert.equal(index.rows[0].input,10);
    assert.equal(readUsageIndex(path.join(dir,"absent.db"),"s"),null,"No file means no records");
    assert.throws(() => readUsageIndex(dir,"s"), e => e.code === "usage_index_unreadable" && e.reason === "not-a-file");
    assert.throws(() => readUsageIndex(file,"s",{ limits:{ turns:5000, rows:0, promptBytes:1<<20 } }), e => e.reason === "bounds","A chat past the bounds is not read in part");
    assert.throws(() => readUsageIndex(file,"s",{ limits:{ turns:5000, rows:10, promptBytes:4 } }), e => e.reason === "bounds");
    assert.throws(() => readUsageIndex(file,"s",{ open(){ throw Object.assign(new Error("locked"),{ code:"ERR_SQLITE_ERROR" }); } }),
        e => e.code === "usage_index_unreadable" && e.reason === "open");
    const old = new DatabaseSync(file); old.exec("DROP TABLE assistant_usage_events"); old.close();
    assert.throws(() => readUsageIndex(file,"s"), e => e.code === "usage_index_unreadable" && e.reason === "schema","An unknown shape is a failed read, not an empty index");
});
test("a skipped or withheld entry only blocks a total when it falls between the prompt and the next prompt", () => {
    const gap = id => ({ id, type: "wire.history_gap", data: { reason: "oversized-line", offset: 1 } });
    const before = steeredRun(); before.events.unshift(gap("wire-gap-before"));
    assert.equal(recordedUsage(retainedUsage(before.events,before.record,false)).total,66,"A pasted image earlier in the chat does not hide this exchange");
    const withheld = steeredRun(); withheld.events[0].data = { ...withheld.events[0].data, content: null, wirePromptCapture: { reason: "credential-excluded" } };
    assert.equal(recordedUsage(retainedUsage(withheld.events,withheld.record,false)).total,66,"Withheld prompt text does not change its exact model counts");
    const inside = steeredRun(); inside.events.splice(6,0,gap("wire-gap-inside"));
    assert.equal(retainedUsage(inside.events,inside.record,false),null);
    const after = steeredRun(); after.events.push(gap("wire-gap-after"));
    assert.equal(retainedUsage(after.events,after.record,false),null,"An unread entry before the next prompt could continue this exchange");
    after.events.push({ id:"next", type:"user.message", timestamp:new Date(1800000000000).toISOString(), data:{ messageId:"next", wireUsageOrigin:"next" } });
    assert.equal(retainedUsage(after.events,after.record,false),null);
});
test("compacting a long open exchange never leaves a smaller exact total", () => {
    let n = 0;
    const e = (type, data) => ({ id: `e-${n}`, type, timestamp: new Date(1700000000000 + 1000 * n++).toISOString(), data });
    const events = [e("wire.history_gap", { reason: "oversized-line", offset: 1 }), e("user.message", { messageId: "m", wireUsageOrigin: "run", wireDelivery: "idle" })];
    const prompt = events[1], record = { sourceSessionId: "s", userPrompt: { sourceEventId: prompt.id, sourceTimestamp: prompt.timestamp }, toolCalls: [{ startEventId: "tool-start", toolCallId: "tool" }] };
    for (let i = 0; i < 101; i++) {
        events.push(e("assistant.turn_start", { turnId: `t${i}` }),
            e("session.usage_record", { apiCallId: `api-${i}`, origin: null, model: "m1", tokens: { freshInput: 10, cacheRead: 0, cacheWrite: 0, output: 1 } }),
            e("assistant.message", { originatingMessageId: "m", wireUsageOrigin: "run", turnId: `t${i}`, wireOriginalModel: { apiCallId: `api-${i}`, model: "m1" },
                ...(i === 0 ? { hasToolRequests: true, wireToolRequestIds: ["tool"] } : i === 100 ? { finalAnswer: true } : {}) }),
            ...(i === 0 ? [{ ...e("tool.execution_start", { toolCallId: "tool" }), id: "tool-start" }] : []),
            e("assistant.turn_end", { turnId: `t${i}` }));
    }
    const kept = continuingUsageContext(events, [record], "s", { contextEvictions: 0 });
    const calls = retainedUsage(usageMatcherEvents(kept), record, false);
    assert.ok(calls === null || recordedUsage(calls).total === 1111, `compaction produced ${calls && recordedUsage(calls).total}`);
    assert.equal(recordedUsage(calls).total, 1111, "The open exchange keeps every round it needs");
});

test("an indexed total stays only while the app records the same closed turn, and index model names are screened", () => {
    const row = id => ({ id, turn: 0, agent: null, model: "m", input: 10, output: 2, cacheRead: 4, cacheWrite: 1, at: "2026-01-01T00:00:0" + id + "Z" });
    const index = { sessionId: "s", turns: [{ turn: 0, text: "x", complete: true }], rows: [row(1), row(2)] };
    const key = id => `wire-usage-index-${createHash("sha256").update(`usage-index:s:${id}`).digest("hex")}`;
    const calls = index.rows.map(r => ({ receiptId: key(r.id), apiCallId: `!${key(r.id).slice(17)}`, origin: null, at: new Date(r.at).toISOString(), model: "m",
        tokens: { freshInput: 5, cacheRead: 4, cacheWrite: 1, output: 2 }, source: "copilot-usage-index" }));
    const saved = { sourceSessionId: "s", userPrompt: { text: "x" }, usageCalls: calls };
    assert.equal(indexedTurnChange(index, saved), null);
    assert.equal(indexedTurnChange(index, { ...saved, userPrompt: { text: "x", sourceTimestamp: row(2).at } }), "index-call-before-prompt",
        "Unchanged numeric rows do not preserve an older total that included a call from before the prompt");
    assert.equal(indexedTurnChange({ ...index, rows: [row(1), { ...row(2), output: 3 }] }, saved), "index-calls-changed", "A corrected amount on the same row makes the total stale");
    assert.equal(indexedTurnChange({ ...index, rows: [row(1), { ...row(2), model: "n" }] }, saved), "index-calls-changed");
    assert.equal(indexedTurnChange({ ...index, rows: [...index.rows, row(3)] }, saved), "index-calls-changed", "A later call in the same turn makes the total stale");
    assert.equal(indexedTurnChange({ ...index, turns: [{ turn: 0, text: "x", complete: false }] }, saved), "index-calls-changed");
    const { events, record } = steeredRun(), journal = events.filter(x => x.type !== "session.usage_record");
    const at = id => new Date(Date.parse(journal.find(x => x.id === id).timestamp) + 3).toISOString();
    let why; indexedUsage(journal, record, { sessionId: "source", turns: [{ turn: 0, text: "Find the notes", complete: true }],
        rows: [1, 2, 3].map(i => ({ id: i, turn: 0, agent: null, model: i === 2 ? "ghp_" + "z".repeat(36) : "m", input: 9, output: 1, cacheRead: 0, cacheWrite: 0, at: at(`reply-${i}`) })) },
        r => { why = r; return null; });
    assert.equal(why, "index-invalid-row");
});
test("an assistant message the producer writes after a background notification is not a rival reply", () => {
    const run = () => { const r = steeredRun(), diag = { credentialExclusions:0 }, ctx = { metering:true, sourceSessionId:"source" }, at = r.events.findIndex(e => e.id === "start-2") + 1;
        const notice = retainEvent({ id:"notice", type:"system.notification", timestamp:r.events[at].timestamp, data:{ kind:{ type:"shell_completed" }, content:"done" } },diag,ctx);
        const note = retainEvent({ id:"note", type:"assistant.message", timestamp:r.events[at].timestamp,
            data:{ messageId:"note-m", content:"Reading the finished command.", toolRequests:[{ toolCallId:"note-tool" }] } },diag,ctx);
        return { ...r, notice, note, at }; };
    const plain = run(); plain.events.splice(plain.at,0,plain.note);
    assert.deepEqual(plain.notice.data,{},"No notification content is retained");
    assert.equal(retainedUsage(plain.events,plain.record,false),null,"Without a notification just before it, a message missing links is still unaccounted");
    const noted = run(); noted.events.splice(noted.at,0,noted.notice,noted.note);
    assert.equal(recordedUsage(retainedUsage(noted.events,noted.record,false)).total,66);
    const later = Array.from({ length:305 },(_,i) => ({ id:`later-${i}`, type:"assistant.turn_start", timestamp:new Date(1800000000000 + i).toISOString(), data:{ turnId:`later-${i}` } }));
    const aged = [...noted.events,...later];
    const kept = continuingUsageContext(aged,[{ ...noted.record, usageCalls:retainedUsage(noted.events,noted.record,false) }],"source",{ contextEvictions:0 });
    assert.ok(kept.some(e => e.id === "notice"),"Compaction of a long open exchange keeps the sanitized notification");
    const modelled = run(); modelled.note.data.wireOriginalModel = { ...modelled.note.data.wireOriginalModel, model:"example" }; modelled.events.splice(modelled.at,0,modelled.notice,modelled.note);
    assert.equal(retainedUsage(modelled.events,modelled.record,false),null,"A reply with recorded model metadata is a model call, not a producer note");
    const unmetered = run(), before = unmetered.events.findIndex(e => e.id === "start-3");
    unmetered.events.splice(before,0,{ id:"start-x", type:"assistant.turn_start", timestamp:unmetered.events[before].timestamp, data:{ turnId:"t-x" } },
        unmetered.notice,unmetered.note,{ id:"end-x", type:"assistant.turn_end", timestamp:unmetered.events[before].timestamp, data:{ turnId:"t-x" } });
    assert.equal(retainedUsage(unmetered.events,unmetered.record,false),null,"A notification does not make an otherwise unmetered round free");
    // As recorded by the producer: the note lands between rounds, its own tool completes, then the round that answers it starts.
    const between = (mutate = () => {}) => { const r = run(), next = r.events.findIndex(e => e.id === "start-3");
        const done = { id:"note-done", type:"tool.execution_complete", timestamp:r.events[next].timestamp, data:{ toolCallId:"note-tool", success:true } };
        const inserted = [r.notice,r.note,done]; mutate(r,inserted); r.events.splice(next,0,...inserted); return r; };
    const gap = between();
    assert.equal(recordedUsage(retainedUsage(gap.events,gap.record,false)).total,66,"A note between rounds, before a metered round, is no rival");
    const strayReply = between((r,inserted) => inserted.push({ id:"stray", type:"assistant.message", timestamp:r.notice.timestamp, data:{ content:"Unlinked." } }));
    assert.equal(retainedUsage(strayReply.events,strayReply.record,false),null,"Anything else before the next round keeps the note unaccounted");
    const bare = between((r) => { const third = r.events.findIndex(e => e.id === "reply-3"); r.events[third] = { ...r.events[third], data:{ ...r.events[third].data, wireOriginalModel:undefined } }; });
    assert.equal(retainedUsage(bare.events,bare.record,false),null,"The following round must be metered by this exchange's own reply");
});
test("replies to a later prompt that repeat the first prompt's message id belong to their own run", () => {
    const {events,record} = steeredRun(), at = Date.parse(events.at(-1).timestamp);
    const e = (id, type, data, n) => ({ id, type, timestamp:new Date(at + 1000 * n).toISOString(), data });
    events.push(e("next","user.message",{content:"And last week?",messageId:"next",wireUsageOrigin:"later",wireDelivery:"idle"},1),
        e("start-9","assistant.turn_start",{turnId:"t-9"},2),
        e("receipt-9","session.usage_record",{apiCallId:"api-9",origin:"later",model:"example",tokens:{freshInput:90,cacheRead:0,cacheWrite:0,output:9}},3),
        e("reply-9","assistant.message",{wireUsageOrigin:"later",originatingMessageId:"root",turnId:"t-9",finalAnswer:true,
            wireOriginalModel:{apiCallId:"api-9",model:"example"}},4), e("end-9","assistant.turn_end",{turnId:"t-9"},5));
    assert.equal(recordedUsage(retainedUsage(events,record,false)).total,66,"The later run's call is not part of the first exchange");
    const stored = { ...record, usageCalls: retainedUsage(events,record,false), originalModelEvidence: { promptMessageId:"root" } };
    const later = events.find(x => x.id === "reply-9"), owner = events.find(x => x.id === "next");
    assert.equal(revisitsUsage([later],stored,events),false);
    assert.equal(revisitsUsage([later],stored,events.filter(e => e !== owner)),true,"A different run ID alone does not establish a different owner");
    assert.equal(revisitsUsage([later],stored,[...events,{...owner,id:"rival-owner"}]),true,"An ambiguous later run may still contest the original");
    events.splice(events.findIndex(x => x.id === "end-9"),0,e("tool-9","tool.execution_start",{toolCallId:"later-tool"},4.5));
    assert.equal(retainedUsage(events,{...record,toolCalls:[...record.toolCalls,{startEventId:"tool-9",toolCallId:"later-tool"}]},false),null,
        "A record that also groups the later prompt's call cannot take only the first exchange's total");
    const gapped = [...events]; gapped.splice(gapped.findIndex(x => x.id === "start-2"),0,{ id:"wire-gap-x", type:"wire.history_gap", data:{ reason:"oversized-line", offset:1 } });
    assert.equal(retainedUsage(gapped,{...record,toolCalls:[...record.toolCalls,{startEventId:"tool-9",toolCallId:"later-tool"}]},false,r=>r),"conflicting-link",
        "Known foreign membership is a conflict even when a gap would otherwise preserve a total");
    // Without its delivery or run, the later prompt can't be shown to be a separate request; that is unverified, not a rival.
    const unstated = gapped.map(x => x.id !== "next" ? x : { ...x, data: { content: x.data.content, messageId: "next" } });
    const withLater = {...record,toolCalls:[...record.toolCalls,{startEventId:"tool-9",toolCallId:"later-tool"}]};
    assert.equal(retainedUsage(unstated,withLater,false,r=>r),"follow-up-link-unverified");
    const reasons = [];
    createUsageReading({}).usageReading((tag, cls, text) => { const n = { textContent: text ?? "", append() {}, classList: { add() {} } }; reasons.push(n.textContent); return n; },
        { append() {}, classList: { add() {} } }, { usageGap: "follow-up-link-unverified", toolCalls: [] }, String, () => "");
    assert.match(reasons.join(" "), /doesn't record whether it continued this request/);
    events.find(x => x.id === "reply-9").data.wireUsageOrigin = "run";
    assert.equal(retainedUsage(events,record,false),null,"A reply under the first run after the next prompt still conflicts");
});
test("an exchange that stopped before a final answer counts every recorded call once the next prompt bounds it", () => {
    const cut = () => { const run = steeredRun(); run.events.splice(run.events.findIndex(e => e.id === "start-3")); return run; };
    const lone = cut();
    assert.equal(retainedUsage(lone.events,lone.record,false),null,"Without a later prompt the exchange may still be running");
    const next = { id:"next", type:"user.message", timestamp:new Date(1800000000000).toISOString(), data:{ messageId:"next", wireUsageOrigin:"later", wireDelivery:"idle" } };
    const bounded = cut(); bounded.events.push(next);
    const calls = retainedUsage(bounded.events,bounded.record,false);
    assert.deepEqual(calls.map(c => c.apiCallId),["api-1","api-2"]); assert.ok(calls.every(c => c.unfinished));
    const late = cut(); late.events.push(next, { ...late.events.find(e => e.id === "reply-2"), id:"late-reply", timestamp:new Date(1800000001000).toISOString(),
        data:{ ...late.events.find(e => e.id === "reply-2").data, wireOriginalModel:{ apiCallId:"api-9", model:"example" } } });
    assert.equal(retainedUsage(late.events,late.record,false),null,"A reply to it after the next prompt means it had not stopped");
    const shut = cut(); shut.events.push({ id:"bye", type:"session.shutdown", timestamp:new Date(1800000000000).toISOString(), data:{} });
    assert.deepEqual(retainedUsage(shut.events,shut.record,false).map(c => c.apiCallId),["api-1","api-2"],"The producer ending the session also ends the exchange");
    shut.events.push({ ...shut.events.find(e => e.id === "reply-2"), id:"after-resume", timestamp:new Date(1800000002000).toISOString(),
        data:{ ...shut.events.find(e => e.id === "reply-2").data, wireOriginalModel:{ apiCallId:"api-8", model:"example" } } });
    assert.equal(retainedUsage(shut.events,shut.record,false),null,"Work resumed after the shutdown means it had not ended");
    const resumed = steeredRun(); resumed.events.splice(resumed.events.findIndex(e => e.id === "start-3"),0,{ id:"bye-2", type:"session.shutdown", timestamp:resumed.events[0].timestamp, data:{} });
    assert.equal(retainedUsage(resumed.events,resumed.record,false),null,"A final answer after a shutdown is resumed work, not this exchange");
    const unbound = cut(); unbound.events.push({ id:"receipt-4", type:"session.usage_record", timestamp:new Date(1799999999000).toISOString(),
        data:{ apiCallId:"api-4", model:"example", tokens:{ freshInput:40, cacheRead:0, cacheWrite:0, output:4 } } }, next);
    assert.equal(retainedUsage(unbound.events,unbound.record,false),null,"An unbound receipt inside the exchange contests the total");
    const compacted = continuingUsageContext(unbound.events,[unbound.record],"source",{ contextEvictions:0 });
    assert.equal(retainedUsage(usageMatcherEvents(compacted),unbound.record,false),null,"Dropping that receipt must not let a smaller total through");
    const sameRun = cut(); sameRun.events.push({ ...unbound.events.at(-2), data:{ ...unbound.events.at(-2).data, origin:"run" } }, next);
    assert.equal(recordedUsage(retainedUsage(sameRun.events,sameRun.record,false)).total,77,"A request-only call under the same run still spent tokens");
    assert.equal(recordedUsage(retainedUsage(usageMatcherEvents(continuingUsageContext(sameRun.events,[sameRun.record],"source",{ contextEvictions:0 })),sameRun.record,false)).total,77);
});
test("only the model request that wrote the final answer measures the answer; the prompt has no count of its own", () => {
    const answered = () => { const run = steeredRun(); run.events.find(e => e.id === "reply-3").data.hasToolRequests = false; return run; };
    const {events,record} = answered(), calls = retainedUsage(events,record,false), usage = recordedUsage(calls);
    assert.deepEqual(calls.filter(c => c.answer).map(c => c.apiCallId),["api-3"]);
    assert.equal(usage.total,66,"Every owned request still counts toward the work behind the response");
    assert.deepEqual(usage.answer,{step:2,output:3},"The answer is that one request's output, not the sum of all output");
    const chunked = answered(), last = chunked.events.find(e => e.id === "reply-3");
    chunked.events.splice(chunked.events.indexOf(last),0,{ ...structuredClone(last), id:"reply-3-reasoning" });
    assert.deepEqual(recordedUsage(retainedUsage(chunked.events,chunked.record,false)).answer,{step:2,output:3},"Another part of the answer's request is the same charge");
    chunked.events.find(e => e.id === "reply-3-reasoning").data.hasToolRequests = true;
    assert.equal(recordedUsage(retainedUsage(chunked.events,chunked.record,false)).answer,null,"A request that also asked for a tool isn't only the answer");
    const legacy = steeredRun();
    assert.equal(recordedUsage(retainedUsage(legacy.events,legacy.record,false)).answer,null,"Without a recorded tool-request flag the answer stays unidentified");
    const stopped = answered(); stopped.events.splice(stopped.events.findIndex(e => e.id === "start-3"));
    stopped.events.push({ id:"next", type:"user.message", timestamp:new Date(1800000000000).toISOString(), data:{ messageId:"next", wireUsageOrigin:"later", wireDelivery:"idle" } });
    assert.equal(recordedUsage(retainedUsage(stopped.events,stopped.record,false)).answer,null,"An exchange that stopped early has no answer");
    const shared = sharedRun();
    for (const e of shared.events) if (e.id.startsWith("answer-")) e.data.hasToolRequests = false;
    assert.deepEqual(shared.records.map(r => retainedUsage(shared.events,r,false).filter(c => c.answer).map(c => c.apiCallId)),[["answer-api-1"],["answer-api-2"]],
        "In a multi-turn chat each prompt's answer is its own request");
    // A count saved before WIRE identified the answer is the same set of charges.
    const saved = calls.map(({answer, ...c}) => c), key = Buffer.alloc(32), source = ["s"];
    assert.equal(recoveredUsageStamp(key,source,{...record,scenarioId:"x",sourceHost:"copilot-app",toolCalls:[]},calls),
        recoveredUsageStamp(key,source,{...record,scenarioId:"x",sourceHost:"copilot-app",toolCalls:[]},saved));
    const copy = r => ({ ...record, sourceHost:"copilot-app", scenarioId:r, userPrompt:{ ...record.userPrompt } });
    const [member] = usageMembers([{ ...copy("a"), usageCalls:calls }, { ...copy("b"), usageCalls:saved }]);
    assert.equal(member.usage.total,66); assert.equal(member.usage.answer,null,"Copies that disagree only about the answer keep the total, not an answer");
    const indexed = calls.map(c => ({ ...c, answer:undefined, source:"copilot-usage-index" }));
    // Reading the chat again adds only the flag, and only to the identical charges.
    assert.deepEqual(withAnswer(saved,calls),calls);
    for (const fresh of [calls.map(c => c.answer ? { ...c, tokens:{ ...c.tokens, output:c.tokens.output + 1 } } : c), calls.slice(1), saved])
        assert.equal(withAnswer(saved,fresh),null);
    assert.equal(withAnswer(calls,calls),null); assert.equal(withAnswer(indexed,calls),null);
    assert.equal(recordedUsage(indexed).answer,null,"The app's usage records don't say which request wrote the answer");
    // A count saved before the answer was marked links it through the measured final answer's own model request.
    const timed = { ...copy("c"), usageCalls:saved, responseTiming:{ status:"measured", promptEventId:"prompt", finalEventId:"reply-3" },
        originalModelEvidence:{ version:1, promptEventId:"prompt", ambiguous:false, responses:["reply-1","reply-2","reply-3"].map((eventId,i) => ({ eventId, apiCallId:`api-${i+1}` })) } };
    assert.deepEqual(usageMembers([timed])[0].usage.answer,{step:2,output:3});
    for (const change of [{ responseTiming:{ status:"unavailable" } }, { originalModelEvidence:{ ...timed.originalModelEvidence, ambiguous:true } },
        { responseTiming:{ ...timed.responseTiming, finalEventId:"reply-9" } }, { usageCalls:indexed }])
        assert.equal(usageMembers([{ ...timed, ...change }])[0].usage.answer,null);
});
test("a prompt's input is what its exchange brought into the conversation, the same whether Copilot's cache was reused or not", () => {
    // Each call sends the whole conversation. Call 1 adds the message (234) to the 10,000 before it; call 2 adds call 1's
    // reply (40, already in Output) and a 500-token tool result; call 3 condenses to 300; call 4 adds its reply (10) and 80.
    const at = n => `2026-12-02T00:00:0${n}Z`, inputs = [10234, 10774, 300, 390], outputs = [40, 10, 10, 7];
    const added = i => i === 2 ? inputs[2] : i ? inputs[i] - inputs[i - 1] : 234;
    const warm = inputs.map((input, i) => ({ model:"m", at:at(i + 1), tokens:{ freshInput:3, cacheRead:input - added(i), cacheWrite:added(i) - 3, output:outputs[i] } }));
    const cold = inputs.map((input, i) => ({ model:"m", at:at(i + 1), tokens:{ freshInput:input, cacheRead:0, cacheWrite:0, output:outputs[i] } }));
    for (const calls of [warm, cold]) {
        const p = recordedUsage(calls, { input:10000 }).prompt;
        assert.equal(p.input, 234 + 500 + 80, "Re-read or re-sent conversation, setup and Copilot's own replies aren't counted");
        assert.deepEqual([p.first, p.work, p.own, p.condensed], [234, 580, 50, [{ from:10774, to:300, after:at(2), at:at(3) }]]);
    }
    assert.equal(recordedUsage(cold, { input:10000 }).prompt.resent, 10000, "A cache miss resends what came before; that's named, not counted");
    assert.equal(recordedUsage(warm, { input:10000 }).prompt.resent, 0, "Re-read from the cache isn't sent again");
    assert.equal(recordedUsage(warm).prompt.input, 814, "Without the call before, a call that re-read its cache shows its new part");
    const unknown = recordedUsage(cold).prompt;
    assert.deepEqual([unknown.input, unknown.reason, unknown.resent, unknown.work], [null, "no-call-before", 10234, 580],
        "A first call that sent everything again, with no earlier call on record, can't be separated");
    const shrunk = recordedUsage(cold, { input:50000 }).prompt;
    assert.deepEqual([shrunk.input, shrunk.basis, shrunk.first, shrunk.resent, shrunk.condensed[0]], [580, "condensed", 0, 0, { from:50000, to:10234, after:null, at:at(1) }],
        "A conversation condensed before the prompt adds nothing; what came in after it is counted");
    const start = recordedUsage(cold, { input:0, chatStart:true }).prompt;
    assert.deepEqual([start.input, start.basis, start.first], [10234 + 580, "chat-start", 10234],
        "A chat's first prompt brings in everything its first call sent, Copilot's setup included, once");
    assert.equal(recordedUsage(cold, { input:0 }).prompt.input, null, "Only a recorded chat start begins from nothing");
    const nested = [cold[0], { model:"s", at:"2026-12-02T00:00:01.500Z", subagent:true, tokens:{ freshInput:90000, cacheRead:0, cacheWrite:0, output:900 } }, ...cold.slice(1)];
    const withChild = recordedUsage(nested, { input:10000 });
    assert.equal(withChild.prompt.input, 814, "A sub-agent's own conversation isn't the main chat's");
    assert.equal(withChild.tokens.output, 967, "Its writing is still in Output");
    assert.equal(recordedUsage([{ model:"m", at:at(1), tokens:{ input:1234, freshInput:null, cacheRead:null, cacheWrite:null, output:2 } }], { input:1000 }).prompt.input, 234,
        "Growth needs only the total input");
});
test("a charge with no input isn't compared, and each smaller call is named on its own without claiming a condense", () => {
    const call = (n, input, output, linkedToolStarts) => ({ model:"m", at:`2026-12-02T00:00:${String(n).padStart(2, "0")}Z`, linkedToolStarts,
        tokens:{ freshInput:input, cacheRead:0, cacheWrite:0, output } });
    // A zero charge closed its round (and started a Work IQ call) without sending the conversation.
    const zero = recordedUsage([call(1, 66530, 5), call(2, 0, 0, ["s1"]), call(3, 67059, 7)], { input:62066 });
    assert.deepEqual([zero.prompt.input, zero.prompt.condensed], [4464 + 524, []], "Not a condense to 0, and the next call isn't counted whole");
    assert.deepEqual(addedSources(zero, [{ startEventId:"s1", tool:"workiq-fetch" }]).tools, [{ tool:"workiq-fetch", tokens:524 }]);
    const earlier = { scenarioId:"a", sourceSessionId:"s", userPrompt:{ sourceEventId:"p1", sourceTimestamp:"2026-12-02T00:00:00Z" },
        followUpPrompts:[{ sourceEventId:"p2" }], usageCalls:[call(1, 900, 5), call(2, 0, 0)] };
    const later = { scenarioId:"b", sourceSessionId:"s", userPrompt:{ sourceEventId:"p2", sourceTimestamp:"2026-12-02T00:01:00Z" }, usageCalls:[call(61, 950, 1)] };
    assert.equal(previousCall(later, [earlier, later]).input, 900, "The call before a prompt skips a zero charge here too");
    // Two request streams interleave: each smaller call is listed, never joined into one range that reads as growth.
    const mixed = recordedUsage([273946, 268133, 276516, 291723, 285051, 306040].map((input, i) => call(i + 1, input, 1)), { input:null, unmetered:true, at:"x" });
    const texts = [], node = text => { const n = { textContent:text ?? "", dataset:{}, classList:{ add() {} }, append() {}, insertRow:() => node(),
        createTHead:() => node(), createTBody:() => node() }; texts.push(n.textContent); return n; };
    createUsageReading({ addedSources }).usageReading((tag, cls, text) => node(text), node(), { usage:mixed, toolCalls:[] }, String, () => "");
    const n = new Intl.NumberFormat().format, said = texts.join(" ");
    assert.ok(said.includes(`2 requests were smaller than the one before each (${n(273946)} to ${n(268133)} and ${n(291723)} to ${n(285051)} tokens)`), said);
    assert.match(said, /condensed the conversation or sent separate requests, and the records don't say which\. They add nothing\. If they were separate/);
    assert.doesNotMatch(said, new RegExp(`from ${n(273946)} to ${n(285051)}`));
    // A smaller call that Copilot's recorded history trim explains is named as that trim in the reader and the WIRE agent; the other stays open.
    const trims = at => ({ version:1, complete:true, events:[{ eventId:"t", at, kind:"compaction", scope:"main" }] });
    const placed = withRecordedTrims(mixed, trims("2026-12-02T00:00:04.500Z"));
    assert.deepEqual(placed.prompt.condensed.map(c => c.trim?.at ?? null), [null, "2026-12-02T00:00:04.500Z"]);
    assert.ok(withRecordedTrims(mixed, trims("2026-12-02T00:00:03.500Z")).prompt.condensed.every(c => !c.trim), "a trim before the larger call explains nothing");
    assert.equal(withRecordedTrims(mixed, { version:1, complete:true, events:[{ eventId:"t", at:"2026-12-02T00:00:04.500Z", kind:"compaction", scope:"sub-agent" }] }), mixed);
    texts.length = 0;
    createUsageReading({ addedSources }).usageReading((tag, cls, text) => node(text), node(), { usage:placed, toolCalls:[] }, () => "4:00:04 PM", () => "");
    const placedSaid = texts.join(" ");
    const trimSentence = `One request was smaller than the one before it (${n(291723)} to ${n(285051)} tokens) because Copilot summarized the chat history between them. It adds nothing.`;
    const openSentence = `Another request was smaller than the one before it (${n(273946)} to ${n(268133)} tokens): Copilot condensed the conversation or sent a separate request, and the records don't say which. It adds nothing.`;
    assert.ok(placedSaid.includes(trimSentence) && placedSaid.includes(openSentence), placedSaid);
    const agentSaid = tokenLinesOf({ usage:placed, toolCalls:[] });
    assert.ok(agentSaid.includes(trimSentence) && agentSaid.includes(openSentence), agentSaid);
    assert.match(tokenLinesOf({ usage:mixed, toolCalls:[] }), /2 requests were smaller than the one before each .*: Copilot condensed the conversation or sent separate requests, and the records don't say which\./);
    assert.equal(recordedUsage([call(1, 239297, 1), call(2, 71933, 1)], { input:200000 }).prompt.afterSmaller, 0,
        "Nothing counted after a last smaller call, so no repeat to warn about");
});
test("the prompt's input is split into the message, each Work IQ result and other tools by the call each one followed", () => {
    const step = (n, input, output, linkedToolStarts) => ({ model:"m", at:`2026-12-02T00:00:0${n}Z`, linkedToolStarts, tokens:{ freshInput:input, cacheRead:0, cacheWrite:0, output } });
    const usage = recordedUsage([step(1, 1200, 40, ["s1"]), step(2, 5240, 300), step(3, 5800, 10)], { input:1000 });
    const parts = addedSources(usage, [{ startEventId:"s1", tool:"workiq-retrieve" }]);
    assert.deepEqual(parts, { message:200, tools:[{ tool:"workiq-retrieve", tokens:4000 }], other:260 });
    assert.equal(parts.message + parts.tools[0].tokens + parts.other, usage.prompt.input, "The parts add up to the prompt's input");
    assert.deepEqual(addedSources(usage, []).tools, [], "A call WIRE can't name stays in other tools and context");
    assert.equal(addedSources(recordedUsage([step(1, 1200, 1)])), null, "No parts when the input can't be separated");
});
test("the call before a prompt comes from the count that saved it, or from the immediately preceding saved interaction in the chat", () => {
    const call = (at, input, output = 5, extra = {}) => ({ model:"m", at, tokens:{ freshInput:input, cacheRead:0, cacheWrite:0, output }, ...extra });
    const earlier = { scenarioId:"a", sourceSessionId:"s", userPrompt:{ sourceEventId:"p1", sourceTimestamp:"2026-12-02T00:00:00Z" }, followUpPrompts:[{ sourceEventId:"p2" }],
        usageCalls:[call("2026-12-02T00:00:01Z", 500), call("2026-12-02T00:00:02Z", 900), call("2026-12-02T00:00:03Z", 70000, 9, { subagent:true })] };
    const later = { scenarioId:"b", sourceSessionId:"s", userPrompt:{ sourceEventId:"p2", sourceTimestamp:"2026-12-02T00:01:00Z" }, usageCalls:[call("2026-12-02T00:01:01Z", 950)] };
    assert.deepEqual(previousCall(later, [earlier, later]), { input:900, at:"2026-12-02T00:00:02Z" }, "The main chat's last call, not a sub-agent's");
    assert.equal(previousCall({ ...later, userPrompt:{ ...later.userPrompt, sourceEventId:"p3" } }, [earlier, later]), null, "Only the immediately preceding prompt");
    assert.deepEqual(previousCall({ ...later, usageBaseline:{ input:940, at:"2026-12-02T00:00:59Z" } }, [earlier, later]).input, 940);
    // A request opened after the earlier exchange's last counted call: the saved call before is not the call before this prompt.
    const unmetered = { ...later, usageBaseline:{ input:null, unmetered:true, at:"2026-12-02T00:00:02Z" },
        usageCalls:[{ model:"m", at:"2026-12-02T00:01:01Z", tokens:{ freshInput:4, cacheRead:100, cacheWrite:946, output:5 } }] };
    assert.equal(previousCall(unmetered, [earlier, unmetered]), unmetered.usageBaseline);
    assert.deepEqual(recordedUsage(unmetered.usageCalls, previousCall(unmetered, [earlier, unmetered])).prompt,
        { input:null, first:null, basis:null, work:0, own:0, growth:[], condensed:[], resent:1050, reread:100, reason:"call-before-unmetered", lastCountedAt:"2026-12-02T00:00:02Z" });
    assert.equal(recordedUsage(unmetered.usageCalls).prompt.reason, "no-call-before");
    const [member] = usageMembers([earlier, later].map(r => ({ ...r, sourceHost:"copilot-app" }))).filter(m => m.record.scenarioId === "b");
    assert.equal(member.usage.prompt.input, 50);
});test("successive compactions of a run-linked exchange and its nesting marker never yield a smaller exact total", () => {
    for (const nested of [false, true]) {
        let n = 0;
        const e = (type, data) => ({ id: `c-${n}`, type, timestamp: new Date(1700000000000 + 1000 * n++).toISOString(), data });
        const prompt = e("user.message", { wireUsageOrigin: "run", wireDelivery: "idle" });
        const record = { sourceSessionId: "s", userPrompt: { sourceEventId: prompt.id, sourceTimestamp: prompt.timestamp }, toolCalls: [{ startEventId: "tool-start", toolCallId: "tool" }] };
        const round = (i, extra = {}) => [e("assistant.turn_start", { turnId: `t${i}` }),
            e("session.usage_record", { apiCallId: `api-${i}`, origin: null, model: "m1", tokens: { freshInput: 10, cacheRead: 0, cacheWrite: 0, output: 1 } }),
            e("assistant.message", { wireUsageOrigin: "run", turnId: `t${i}`, wireOriginalModel: { apiCallId: `api-${i}`, model: "m1" }, ...extra }),
            ...(i === 0 ? [{ ...e("tool.execution_start", { toolCallId: "tool" }), id: "tool-start" }] : []), e("assistant.turn_end", { turnId: `t${i}` })];
        let context = [prompt, ...round(0, { hasToolRequests: true, wireToolRequestIds: ["tool"] }), ...(nested ? [e("subagent.started", {})] : [])];
        for (const batch of [[1, 60], [60, 101]]) {
            for (let i = batch[0]; i < batch[1]; i++) context.push(...round(i, i === 100 ? { finalAnswer: true } : {}));
            context = continuingUsageContext(context, [record], "s", { contextEvictions: 0 });
        }
        const calls = retainedUsage(usageMatcherEvents(context), record, false);
        if (nested) assert.equal(calls, null, "Compaction must not erase the nesting that makes the main-agent total incomplete");
        else assert.equal(recordedUsage(calls)?.total, 1111);
    }
});
test("pruning an earlier exchange's rounds reports missing history instead of a smaller total", () => {
    let n = 0;
    const e = (type, data) => ({ id: `p-${n}`, type, timestamp: new Date(1700000000000 + 1000 * n++).toISOString(), data });
    const prompt = e("user.message", { wireUsageOrigin: "run", wireDelivery: "idle" });
    const record = { sourceSessionId: "s", userPrompt: { sourceEventId: prompt.id, sourceTimestamp: prompt.timestamp }, toolCalls: [{ startEventId: "tool-start", toolCallId: "tool" }] };
    const events = [prompt];
    for (let i = 0; i < 101; i++) events.push(e("assistant.turn_start", { turnId: `t${i}` }),
        e("assistant.message", { wireUsageOrigin: "run", turnId: `t${i}`, wireOriginalModel: { apiCallId: `api-${i}`, model: "m1" }, ...(i === 0 ? { hasToolRequests: true, wireToolRequestIds: ["tool"] } : {}) }),
        ...(i < 100 ? [e("session.usage_record", { apiCallId: `api-${i}`, origin: "run", model: "m1", tokens: { freshInput: 10, cacheRead: 0, cacheWrite: 0, output: 1 } })] : []),
        ...(i === 0 ? [{ ...e("tool.execution_start", { toolCallId: "tool" }), id: "tool-start" }] : []), e("assistant.turn_end", { turnId: `t${i}` }));
    events.push(e("user.message", { wireUsageOrigin: "next", wireDelivery: "idle", messageId: "next" }));
    for (let i = 0; i < 120; i++) events.push(e("assistant.turn_start", { turnId: `n${i}` }), e("assistant.turn_end", { turnId: `n${i}` }));
    const kept = continuingUsageContext(events, [record], "s", { contextEvictions: 0 });
    kept.push(e("session.usage_record", { apiCallId: "api-100", origin: "run", model: "m1", tokens: { freshInput: 10, cacheRead: 0, cacheWrite: 0, output: 1 } }));
    let why; const calls = retainedUsage(usageMatcherEvents(kept), record, false, r => { why = r; return null; });
    assert.ok(calls === null || recordedUsage(calls).total === 1111, `pruning produced ${calls && recordedUsage(calls).total}`);
});
function reviewFixture(messageId = false) {
    let clock = 1700000000000;
    const event = (id, type, data) => ({ id, type, timestamp: new Date(clock += 1000).toISOString(), data });
    const prompt = event("p", "user.message", { content: "Invented question", wireUsageOrigin: "run", wireDelivery: "idle", ...(messageId ? { messageId: "root" } : {}) });
    const record = { scenarioId: "scenario", sourceHost: "copilot-app", sourceSessionId: "s",
        userPrompt: { sourceEventId: prompt.id, sourceTimestamp: prompt.timestamp, text: prompt.data.content }, toolCalls: [{ startEventId: "tool", toolCallId: "tool" }] };
    return { event, prompt, record };
}

test("a late last receipt after compaction reports missing history, not a smaller total", () => {
    const { event: e, prompt, record } = reviewFixture(), events = [prompt];
    for (let n = 0; n < 101; n++) events.push(e(`s${n}`, "assistant.turn_start", { turnId: `t${n}` }),
        e(`r${n}`, "assistant.message", { turnId: `t${n}`, wireUsageOrigin: "run", wireOriginalModel: { apiCallId: `api${n}`, model: "example" },
            hasToolRequests: true, ...(n === 80 ? { wireToolRequestIds: ["tool"] } : {}) }),
        ...(n === 80 ? [e("tool", "tool.execution_start", { toolCallId: "tool" }), e("done", "tool.execution_complete", { toolCallId: "tool", success: true })] : []),
        e(`u${n}`, "session.usage_record", { apiCallId: `api${n}`, origin: null, model: "example", tokens: { freshInput: 10, cacheRead: 0, cacheWrite: 0, output: 1 } }),
        e(`z${n}`, "assistant.turn_end", { turnId: `t${n}` }));
    const late = events.find(x => x.id === "u100"), pending = events.filter(x => x !== late);
    pending.push(e("next", "user.message", { content: "Independent question", wireUsageOrigin: "other", wireDelivery: "idle" }),
        e("next-start", "assistant.turn_start", { turnId: "next-turn" }));
    late.timestamp = new Date(Date.parse(pending.at(-1).timestamp) + 1000).toISOString();
    assert.equal(recordedUsage(retainedUsage([...pending, late], record, false)).total, 1111);
    const kept = retainedUsage(usageMatcherEvents([...continuingUsageContext(pending, [record], "s", { contextEvictions: 0 }), late]), record, false);
    assert.equal(recordedUsage(kept).total, 1111, "An uncounted exchange keeps its rounds while the next one is open");
    pending.push(e("third", "user.message", { content: "Another question", wireUsageOrigin: "third", wireDelivery: "idle" }),
        e("third-start", "assistant.turn_start", { turnId: "third-turn" }));
    late.timestamp = new Date(Date.parse(pending.at(-1).timestamp) + 1000).toISOString();
    let reason;
    const calls = retainedUsage(usageMatcherEvents([...continuingUsageContext(pending, [record], "s", { contextEvictions: 0 }), late]), record, false,
        value => { reason = value; return null; });
    assert.equal(calls, null, `Incorrect exact total: ${calls && recordedUsage(calls).total}`);
    assert.equal(reason, "history-gap");
});

test("an identical redelivery after compaction does not retire a verified indexed total", () => {
    const { event: e, prompt, record } = reviewFixture(true), journal = [prompt], rows = [];
    for (let n = 0; n < 800; n++) {
        const start = e(`s${n}`, "assistant.turn_start", { turnId: `t${n}` });
        const reply = e(`r${n}`, "assistant.message", { turnId: `t${n}`, wireUsageOrigin: "run", originatingMessageId: "root",
            wireOriginalModel: { apiCallId: `api${n}`, model: "example" }, hasToolRequests: n !== 799, finalAnswer: n === 799, ...(n === 0 ? { wireToolRequestIds: ["tool"] } : {}) });
        journal.push(start, reply, ...(n === 0 ? [e("tool", "tool.execution_start", { toolCallId: "tool" }), e("done", "tool.execution_complete", { toolCallId: "tool", success: true })] : []),
            e(`z${n}`, "assistant.turn_end", { turnId: `t${n}` }));
        rows.push({ id: n + 1, turn: 0, agent: null, model: "example", input: 10, output: 1, cacheRead: 0, cacheWrite: 0, at: reply.timestamp });
    }
    const index = { sessionId: "s", turns: [{ turn: 0, text: prompt.data.content, complete: true }], rows };
    record.usageCalls = indexedUsage(journal, record, index);
    assert.equal(recordedUsage(record.usageCalls).total, 8800);
    const context = continuingUsageContext(journal, [record], "s", { contextEvictions: 0 });
    const incoming = [journal.find(x => x.id === "r799")], events = usageMatcherEvents([...context, ...incoming]);
    assert.equal(extendsExchange(events, incoming, record, new Set(context.map(x => x.id))) || indexedTurnChange(index, record) !== null, false);
    const observer = e("observer", "assistant.turn_start", { turnId: "observer-turn", wireUsageExcluded: true });
    assert.equal(extendsExchange([...journal, observer], [observer], record, new Set()), false, "An observer entry cannot retire a saved reading when the index is off");
});

function nestingRun(kind) {
    let clock = 1700000000000;
    const e = (id, type, data, extra = {}) => ({ id, type, timestamp: new Date(clock += 1000).toISOString(), data, ...extra });
    const prompt = e("p", "user.message", { content: "Invented question", messageId: "root", wireUsageOrigin: "run", wireDelivery: "idle" });
    const record = { sourceSessionId: "s", userPrompt: { sourceEventId: prompt.id, sourceTimestamp: prompt.timestamp }, toolCalls: [{ startEventId: "tool", toolCallId: "tool" }] };
    const events = [prompt];
    if (kind === "subagent") events.push(e("nested", "subagent.started", {}));
    else if (kind === "nested-tool") events.push(e("nested-start", "tool.execution_start", { toolCallId: "nested", toolName: "workiq-fetch", parentToolCallId: "parent" }, { agentId: "child" }),
        e("nested-end", "tool.execution_complete", { toolCallId: "nested", success: true }, { agentId: "child" }));
    // An unsupported nested start is not retained; only its completion remains.
    else events.push(e("nested-end", "tool.execution_complete", { toolCallId: "nested", success: true }, { agentId: "child" }));
    for (let n = 0; n < 160; n++) events.push(e(`noise-start-${n}`, "tool.execution_start", { toolCallId: `noise-${n}`, toolName: "workiq-fetch" }),
        e(`noise-end-${n}`, "tool.execution_complete", { toolCallId: `noise-${n}`, success: true }));
    for (let n = 0; n < 2; n++) events.push(e(`s${n}`, "assistant.turn_start", { turnId: `t${n}` }),
        e(`r${n}`, "assistant.message", { turnId: `t${n}`, originatingMessageId: "root", wireUsageOrigin: "run", wireOriginalModel: { apiCallId: `api${n}`, model: "example" },
            hasToolRequests: n === 0, finalAnswer: n === 1, ...(n === 0 ? { wireToolRequestIds: ["tool"] } : {}) }),
        ...(n === 0 ? [e("tool", "tool.execution_start", { toolCallId: "tool" }), e("done", "tool.execution_complete", { toolCallId: "tool", success: true })] : []),
        e(`u${n}`, "session.usage_record", { apiCallId: `api${n}`, origin: "run", model: "example", tokens: { freshInput: 10, cacheRead: 0, cacheWrite: 0, output: 1 } }),
        e(`z${n}`, "assistant.turn_end", { turnId: `t${n}` }));
    events.push(e("next", "user.message", { content: "Next question", messageId: "next", wireUsageOrigin: "other", wireDelivery: "idle" }));
    return { events, record };
}

for (const kind of ["subagent", "nested-tool", "orphan-nested-completion"]) test(`compaction preserves an older exchange's ${kind} completeness barrier`, () => {
    const { events, record } = nestingRun(kind);
    let before; assert.equal(retainedUsage(events, record, false, r => { before = r; return null; }), null);
    assert.equal(before, "incomplete-or-nested");
    let reason;
    const calls = retainedUsage(usageMatcherEvents(continuingUsageContext(events, [record], "s", { contextEvictions: 0 })), record, false, r => { reason = r; return null; });
    assert.equal(calls, null, `Incorrect exact total: ${calls && recordedUsage(calls).total}`);
    assert.ok(["history-gap", "incomplete-or-nested"].includes(reason), reason);
});

test("only an entry for this response's own open turn shows it being written, never another prompt's explicit reply or charge", () => {
    let n = 0;
    const e = (type, data) => ({ id: `e${n++}`, type, timestamp: new Date(1800000000000 + n * 1000).toISOString(), data });
    const run = (b, a) => {
        const A = e("user.message", { messageId: "a", wireUsageOrigin: a, wireDelivery: "idle" }), B = e("user.message", { messageId: "b", wireUsageOrigin: b, wireDelivery: "idle" });
        const reply = (message, origin, turnId, apiCallId) => e("assistant.message", { originatingMessageId: message, wireUsageOrigin: origin, turnId, wireOriginalModel: { apiCallId, model: "m" } });
        const aTurn = e("assistant.turn_start", { turnId: "ta" }), aReply = reply("a", a, "ta", "req-a"), aEnd = e("assistant.turn_end", { turnId: "ta" });
        return { A, B, reply, earlier: [A, aTurn, aReply, aEnd, B, e("assistant.turn_start", { turnId: "tb" }), reply("b", b, "tb", "req-b")],
            record: { userPrompt: { sourceEventId: B.id, sourceTimestamp: B.timestamp } } };
    };
    const progress = (s, added) => responseProgress([...s.earlier, ...added], s.record, new Set(added.map(x => x.id)));
    const distinct = run("run-b", "run-a");
    const lateTurn = [e("assistant.turn_start", { turnId: "ta2" }), distinct.reply("a", "run-a", "ta2", "req-a2")];
    assert.equal(progress(distinct, lateTurn).writtenAt, null, "Another prompt's reply on its own later turn is not this response being written");
    const shared = run("shared", "shared");
    assert.equal(progress(shared, [e("session.usage_record", { origin: "shared", apiCallId: "req-a", model: "m" })]).writtenAt, null,
        "A shared run doesn't let the other prompt's known charge mark this response");
    for (const s of [distinct, shared]) {
        const own = s.reply("b", s === shared ? "shared" : "run-b", "tb", "req-b2");
        assert.equal(progress(s, [own]).writtenAt, own.timestamp, "This response's own reply still shows it being written");
    }
    // A's reply before B names turn ta-x and tool-a; B's own turn then ends. A delayed start of A's turn and A's tool result can't reopen B.
    const A = e("user.message", { messageId: "a", wireUsageOrigin: "run-a", wireDelivery: "idle" });
    const aReply = e("assistant.message", { originatingMessageId: "a", wireUsageOrigin: "run-a", turnId: "ta-x", wireToolRequestIds: ["tool-a"], wireOriginalModel: { apiCallId: "req-ax", model: "m" } });
    const B = e("user.message", { messageId: "b", wireUsageOrigin: "run-b", wireDelivery: "idle" });
    const ended = [A, aReply, B, e("assistant.turn_start", { turnId: "tb-x" }),
        e("assistant.message", { originatingMessageId: "b", wireUsageOrigin: "run-b", turnId: "tb-x", wireOriginalModel: { apiCallId: "req-bx", model: "m" } }),
        e("assistant.turn_end", { turnId: "tb-x" })];
    const late = [e("assistant.turn_start", { turnId: "ta-x" }), e("tool.execution_complete", { toolCallId: "tool-a", success: true })];
    assert.deepEqual(responseProgress([...ended, ...late], { userPrompt: { sourceEventId: B.id, sourceTimestamp: B.timestamp } }, new Set(late.map(x => x.id))),
        { open: false, writtenAt: null }, "Late activity owned by another prompt can't reopen this response's ended turn");
});