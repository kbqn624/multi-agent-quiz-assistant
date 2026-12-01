// 已提供的输出校验：JSON 能解析，不代表题目格式和审核结论一定正确。
export type Quiz = { question: string; options: string[]; answerIndex: number };
export type Review = { pass: boolean; correctIndexes: number[]; feedback: string };
export class QuizFormatError extends Error {}

export function validateQuiz(value: unknown): Quiz {
  const draft = value as Partial<Quiz> | null;
  if (!draft || typeof draft.question !== "string" || !draft.question.trim()) {
    throw new QuizFormatError("题干必须是非空字符串。");
  }
  if (!Array.isArray(draft.options) || draft.options.length !== 4 ||
    draft.options.some((option) => typeof option !== "string" || !option.trim())) {
    throw new QuizFormatError("必须提供四个非空选项。");
  }
  // 模型有时自行添加 A./B. 标签，先去掉标签，避免相同内容因标签不同而漏检。
  const options = draft.options.map((option) => option.trim().replace(/^[A-Da-d](?:[.)]\s+|[、:：）]\s*)/, ""));
  if (options.some((option) => !option.trim())) throw new QuizFormatError("选项不能只有编号而没有内容。");
  if (new Set(options).size !== 4) throw new QuizFormatError("四个选项不能重复。");
  if (typeof draft.answerIndex !== "number" || !Number.isInteger(draft.answerIndex) ||
    draft.answerIndex < 0 || draft.answerIndex > 3) {
    throw new QuizFormatError("answerIndex 必须是 0～3 的整数，不能使用 1～4 编号。");
  }
  return { question: draft.question.trim(), options, answerIndex: draft.answerIndex };
}

export function validateReview(value: unknown, draft: Quiz): Review {
  const review = value as Partial<Review> | null;
  if (!review || typeof review.pass !== "boolean" ||
    !Array.isArray(review.correctIndexes) ||
    review.correctIndexes.some((index) => !Number.isInteger(index) || index < 0 || index > 3) ||
    new Set(review.correctIndexes).size !== review.correctIndexes.length ||
    typeof review.feedback !== "string" || !review.feedback.trim()) {
    throw new Error("审核输出格式不正确：需要布尔值 pass、0～3 的正确选项索引数组 correctIndexes 和非空 feedback。");
  }
  const indexes = review.correctIndexes;
  // 不能仅因模型写了 pass:true 就放行；索引还必须说明唯一正确答案与标注一致。
  // 这里检查的是结论的一致性，选项在语义上是否正确仍需要审核智能体判断。
  if (indexes.length !== 1 || indexes[0] !== draft.answerIndex) {
    return {
      pass: false,
      correctIndexes: indexes,
      feedback: `审核判断正确选项为 [${indexes.join(", ")}]，题目标注为 ${draft.answerIndex}；必须只有一个正确选项且索引一致。${review.feedback}`,
    };
  }
  return { pass: review.pass, correctIndexes: indexes, feedback: review.feedback.trim() };
}
