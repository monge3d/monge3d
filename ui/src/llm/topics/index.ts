// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The topics of api_reference. Each is a file `<name>.topic.ts` of this folder exporting `topic`: a
// workshop adds its own file, and the tool, its refusal, the list and the prompt's map follow.

/** A journal a topic shows, run on a new part by the tests on the real engine. */
export interface TopicExample {
  title: string;
  code: string;
  /** What the journal prints, line by line, when it builds what it says; left out where a test of its own pins what it builds. */
  printed?: readonly string[];
}

export interface ReferenceTopic {
  /** What `api_reference({topic})` takes. */
  name: string;
  /** One line, in the list of topics. */
  summary: string;
  /** The workshop the system prompt's map sends to this topic, in a few words ("assemblies"); none for a topic of part modelling. */
  workshop?: string;
  text(): string;
  /** Every journal the text shows, each also in the text. */
  examples: readonly TopicExample[];
}

/** The topic that lists the others. */
export const LIST_TOPIC = "workshops";

const found = import.meta.glob<{ topic: ReferenceTopic }>("./*.topic.ts", { eager: true });

/** Every topic, by name. */
export const TOPICS: readonly ReferenceTopic[] = Object.values(found)
  .map((each) => each.topic)
  .sort((a, b) => a.name.localeCompare(b.name));

export const topicNames = (): string[] => [LIST_TOPIC, ...TOPICS.map((each) => each.name)];

/** The answer of `api_reference({topic: "workshops"})`. */
export function topicList(topics: readonly ReferenceTopic[] = TOPICS): string {
  return [
    "Topics of api_reference({topic}), read before working in a workshop:",
    ...topics.map((each) => `- ${each.name}${each.workshop ? ` (${each.workshop})` : ""}: ${each.summary}`),
  ].join("\n");
}

/** The text of a topic, or null for a name no topic has. */
export function topicText(name: string, topics: readonly ReferenceTopic[] = TOPICS): string | null {
  if (name === LIST_TOPIC) return topicList(topics);
  return topics.find((each) => each.name === name)?.text() ?? null;
}

/** The refusal of an unknown topic: every name, then the list. */
export const unknownTopic = (name: unknown, topics: readonly ReferenceTopic[] = TOPICS): string => `no topic ${String(name)}; topic is ${[LIST_TOPIC, ...topics.map((each) => each.name)].join(", ")}\n${topicList(topics)}`;

/** The line of the system prompt that sends each workshop to its topic; empty while no workshop has one. */
export function workshopMap(topics: readonly ReferenceTopic[] = TOPICS): string {
  const workshops = topics.filter((each) => each.workshop);
  if (workshops.length === 0) return "";
  // The prompt has a size ceiling and every workshop adds to this line: a topic is named alone when its name says the workshop.
  const plain = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");
  const named = workshops.map((each) => (plain(each.workshop ?? "") === plain(each.name) ? each.name : `${each.name} (${each.workshop})`));
  return `Workshops, read api_reference({topic}) first: ${named.join(", ")}; topic "${LIST_TOPIC}" lists every topic.`;
}
