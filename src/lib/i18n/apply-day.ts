import type { Locale } from "./dictionaries";

const he = {
  title: "הגשות היום",
  count: "{n} הגשות היום",
  ofGoal: "{n} מתוך {goal}",
  met: "עמדת ביעד היום",
  left: "עוד {n} הגשות ליעד",
  streak: "רצף של {n} ימים",
  goalLabel: "יעד יומי",
  goalHint: "כמה הגשות ביום. לדוגמה 30. שדה ריק משאיר רק את הספירה.",
  save: "שמירה",
  saved: "היעד נשמר",
  invalid: "יעד בין 1 ל-100",
  week: "שבעת הימים האחרונים",
  today: "היום",
};

const en: typeof he = {
  title: "Applications today",
  count: "{n} applications today",
  ofGoal: "{n} of {goal}",
  met: "Daily goal reached",
  left: "{n} more to reach the goal",
  streak: "{n}-day streak",
  goalLabel: "Daily goal",
  goalHint: "Applications per day. For example 30. Leave empty to keep the count only.",
  save: "Save",
  saved: "Goal saved",
  invalid: "Use a goal from 1 to 100",
  week: "Last 7 days",
  today: "Today",
};

export type ApplyDayStrings = typeof he;
export const applyDayStrings = (locale: Locale | string): ApplyDayStrings => (locale === "en" ? en : he);

export function fillApply(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ""));
}
