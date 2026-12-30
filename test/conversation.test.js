import test from "node:test";
import assert from "node:assert/strict";
import { shop } from "../shopping.js";

function model(...outputs) {
  return {
    inputs: [],
    run(_, params) {
      this.inputs.push(JSON.parse(params.messages[1].content));
      const output = outputs.shift();
      if (output instanceof Error) throw output;
      return { response: output };
    }
  };
}

test("general advice and small talk keep the conversation without starting a search", async () => {
  const history = Array.from({length:5}, (_,i) => ({question:"질문 " + i, answer:"답변 " + i}));
  const ai = model({action:"reply",answer:"숫자 키패드를 뺀 배열이에요.",suggestions:[]});
  const result = await shop({question:"텐키리스가 무슨 뜻이야?",history},ai,"qwen");
  assert.equal(ai.inputs.length,1);
  assert.deepEqual(ai.inputs[0].history,history);
  assert.equal(result.answer,"숫자 키패드를 뺀 배열이에요.");
  assert.deepEqual(result.suggestions,[]);
  assert.equal(result.context.asked,"");
  assert.equal(result.items,undefined);
  assert.equal(await shop({question:"테스트",history:[...history,...history]},ai,"qwen"),null);
});

test("a single useful clarification can lead directly to results without a mandatory budget", async () => {
  const start = model({action:"search",type:"키보드",ask:"detail",answer:"주로 어디서 쓰실 건가요?",suggestions:["도서관","집"]});
  const first = await shop({question:"키보드 살까 하는데"},start,"qwen");
  assert.equal(first.context.asked,"detail");
  assert.equal(first.answer,"주로 어디서 쓰실 건가요?");
  assert.deepEqual(first.suggestions,["도서관","집"]);
  const ai = model({action:"search",quiet:true,ask:"max",answer:"예산이 얼마예요?"}, {
    answer:"저소음으로 표시된 제품부터 살펴보세요.", reasons:[]
  });
  const second = await shop({question:"도서관에서요. 일단 보여줘",context:first.context},ai,"qwen");
  assert.equal(second.action,"recommend");
  assert.equal(second.context.wants.quiet,true);
  assert.equal(second.context.wants.max,undefined);
  assert.equal(second.context.asked,"");
  assert.equal(ai.inputs.length,2);
});

test("the answer uses the new search results and maps reasons by number and price, never by generated order", async () => {
  const question="밤에 룸메이트가 자서 조용한 키보드가 필요해";
  const history=[{ question:"좁은 기숙사 책상에서 써", answer:"책상 공간도 고려할게요." }];
  const ai = model({action:"search",type:"키보드",max:50000,quiet:true}, {
    answer:"이 중에는 숫자키를 뺀 K380S가 좁은 책상에 잘 맞겠어요.",
    reasons:[
      {number:3,price:36330,text:"미니 배열이라 마우스 놓을 공간이 더 생겨요."},
      {number:1,price:99999,text:"다른 상품 설명"},
      {number:2,price:18900,text:"케이블로 연결할 수 있어요."}
    ],
    suggestions:["유선은 어때?","유선은 어때?",question,"바로 구매해","https://example.org","무게 차이는?"],
    action:"save", items:[{name:"없는 상품"}]
  });
  const result = await shop({question,history},ai,"qwen");
  assert.equal(ai.inputs.length,2);
  assert.deepEqual(ai.inputs[1].history,history);
  assert.equal(ai.inputs[1].question,question);
  assert.deepEqual(ai.inputs[1].candidates.map(p=>p.name),result.context.picks);
  assert.equal(ai.inputs[1].candidates[0].평점,undefined);
  assert.equal(result.action,"recommend");
  assert.match(result.answer,/좁은 책상/);
  assert.deepEqual(result.reasons,["","케이블로 연결할 수 있어요.","미니 배열이라 마우스 놓을 공간이 더 생겨요."]);
  assert.deepEqual(result.suggestions,["유선은 어때?","무게 차이는?"]);
  assert.equal(result.items[2].name,"로지텍 K380S 스모키블랙");
});

test("a missing explanation never discards the search or repeats it", async () => {
  const ai = model({action:"search",type:"이어폰",fit:true,max:50000},new Error("quota"));
  const result = await shop({question:"운동용 이어폰"},ai,"qwen");
  assert.equal(result.action,"recommend");
  assert.equal(ai.inputs.length,2);
  assert.ok(result.answer.includes(result.items[0].name));
  assert.match(result.answer,/참고가/);
});

test("an over-budget turn offers an alternative based on the actual minimum price", async () => {
  const ai = model({action:"search",type:"이어폰",fit:true,max:20000},{
    answer:"귀걸이형은 32,500원부터 있어요. 예산을 유지하고 다른 착용 방식도 볼까요?",
    suggestions:["다른 착용 방식도 볼게","예산을 늘려볼래"]
  });
  const result = await shop({question:"운동용 2만 원까지"},ai,"qwen");
  assert.equal(ai.inputs[1].minimumPrice,32500);
  assert.deepEqual(ai.inputs[1].candidates,[]);
  assert.equal(result.context.asked,"relax");
  assert.match(result.answer,/32,500원/);
});

test("search terms strip duplicate features but keep the requested brand", async () => {
  const ai = model({action:"search",type:"키보드",quiet:true,keyword:"조용한 로지텍 저소음 키보드"}, {
    answer:"로지텍 K380S가 있어요."
  });
  const result = await shop({question:"조용한 로지텍 키보드 골라줘"},ai,"qwen");
  assert.equal(result.query,"로지텍 저소음 키보드");
  assert.equal(result.context.wants.keyword,"로지텍");
  assert.equal(result.items.length,1);
});

test("a user can ask about a keyboard without being asked to set a price first", async () => {
  const ai = model({action:"explain",answer:"노트북처럼 낮은 키를 선호한다면 펜타그래프도 살펴보세요."});
  const result = await shop({question:"노트북이랑 비슷한 키감은 뭐야?"},ai,"qwen");
  assert.equal(result.action,"reply");
  assert.match(result.answer,/펜타그래프/);
  assert.equal(result.context.asked,"");
  assert.equal(ai.inputs.length,1);
});

test("asking for a definition is not a layout preference in the next search", async () => {
  const history=[{question:"텐키리스가 뭐야?",answer:"숫자 키패드를 뺀 키보드예요."}];
  const plan={action:"search",type:"키보드",quiet:true,small:true,layoutEvidence:"텐키리스"};
  const direct=await shop({question:"밤에 쓸 조용한 키보드",history},model(plan,{answer:"저소음 모델이에요."}),"qwen");
  assert.equal(direct.query,"저소음 키보드");
  const requested=await shop({question:"텐키리스로 조용한 키보드",history},model(plan,{answer:"작은 키보드예요."}),"qwen");
  assert.equal(requested.query,"저소음 미니 키보드");
});
