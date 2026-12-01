import assert from "node:assert/strict";
import { test } from "node:test";
import { validateQuiz, validateReview } from "../quiz-validation.js";

const draft = { question: "示例题干", options: ["选项甲", "选项乙", "选项丙", "选项丁"], answerIndex: 0 };

test("拒绝重复选项和把选项索引误写为 1～4 的题目", () => {
  assert.throws(() => validateQuiz({ ...draft, options: ["相同", " 相同 ", "丙", "丁"] }));
  assert.throws(() => validateQuiz({ ...draft, options: ["A. 正确", "B. 重复内容", "C. 其他内容", "D. 重复内容"] }));
  assert.throws(() => validateQuiz({ ...draft, answerIndex: 4 }));
  assert.throws(() => validateQuiz({ ...draft, answerIndex: "0" }));
});

test("审核写了通过，但多解或索引不一致时不能放行", () => {
  for (const correctIndexes of [[], [0, 1], [2]]) {
    assert.equal(validateReview({ pass: true, correctIndexes, feedback: "检查意见" }, draft).pass, false);
  }
});

test("保留语义审核的拒绝，不能只因索引正确就强行通过", () => {
  const review = { pass: false, correctIndexes: [0], feedback: "题干存在歧义" };
  assert.deepEqual(validateReview(review, draft), review);
});

test("通过且唯一答案一致才放行；字符串布尔值或缺失意见应明确报错", () => {
  const review = { pass: true, correctIndexes: [0], feedback: "资料支持选项 0" };
  assert.deepEqual(validateReview(review, draft), review);
  assert.throws(() => validateReview({ ...review, pass: "false" }, draft));
  assert.throws(() => validateReview({ ...review, feedback: "" }, draft));
});
