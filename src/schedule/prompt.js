"use strict";

function buildAiPrompt() {
  return `You are my school timetable assistant.

I will send you a photo or screenshot of my class timetable. Read it carefully and return ONLY valid JSON (no explanations, no markdown fences) in exactly this shape:

{
  "profile": {
    "group": "10-A",
    "institution": "",
    "defaultRoom": "204"
  },
  "schedule": {
    "activeDays": [1, 2, 3, 4, 5],
    "slots": [
      { "start": "08:30", "end": "09:15" },
      { "start": "09:25", "end": "10:10" },
      { "start": "10:20", "end": "11:05" },
      { "start": "11:25", "end": "12:10" },
      { "start": "12:20", "end": "13:05" },
      { "start": "13:15", "end": "14:00" }
    ],
    "breaks": [
      { "afterSlot": 3, "start": "11:05", "end": "11:25", "label": "Lunch" }
    ],
    "subjects": [
      { "name": "Mathematics", "teacher": "Ms. Smith", "room": "204", "color": "#38BDF8" },
      { "name": "Physics", "teacher": "Mr. Brown", "room": "301", "color": "#A78BFA" }
    ],
    "timetable": {
      "1": ["Mathematics", "Physics", null, "Mathematics"],
      "2": ["Physics", null, "Mathematics"],
      "3": ["Mathematics", "Physics"],
      "4": ["Physics", "Mathematics"],
      "5": ["Mathematics", null, "Physics"]
    },
    "timetableB": null,
    "alternatingWeeks": false
  }
}

Rules:
1. Day numbers: Monday = 1, Tuesday = 2, Wednesday = 3, Thursday = 4, Friday = 5, Saturday = 6, Sunday = 0.
2. Times must be 24-hour HH:MM. If the photo only shows lesson numbers, invent a realistic bell schedule starting at 08:30 with 45-minute lessons and 10-minute breaks.
3. Every subjects[] entry must have name, teacher, room and a vibrant hex color. Colors must be different.
4. timetable maps each day number to an array in lesson order. Use the subject name exactly as written in subjects[].name, or null for a free slot.
5. Include every active day in both "activeDays" and "timetable".
6. If the timetable repeats every week: "alternatingWeeks": false and "timetableB": null.
7. If Week 1 and Week 2 are different: "alternatingWeeks": true. Put Week 1 in "timetable" and Week 2 in "timetableB" (same shape as "timetable").
8. Return JSON only. Do not wrap it in \`\`\`.

After you output the JSON, I will paste it into a Telegram bot that builds my iPhone widget.`;
}

module.exports = { buildAiPrompt };
