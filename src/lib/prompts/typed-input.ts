// What both models are told about text and images the user types or pastes (#117).

export const VOICE_TYPED_INPUT = `The user can also type text or paste images and screenshots into the conversation. The backend receives them, not you: you can't see the images. When one arrives, speak the backend's answer, and never say you can't see what the user sent.`;

export const BACKEND_TYPED_INPUT = `The user can type text or paste images and screenshots into the conversation; they arrive as user messages.
- Typed text is exact: take spellings, names, identifiers, URLs and log lines from it verbatim, and prefer it over what you heard.
- Look at images before answering and say what you saw that matters, in the spoken lead; details go in the Markdown part.`;
