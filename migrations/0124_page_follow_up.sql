-- Private onboarding follow-up progress, independent of the page's draft and published content.
CREATE TABLE page_follow_up (
  page_key TEXT NOT NULL,
  field_key TEXT NOT NULL,
  question TEXT,
  answer_json TEXT,
  PRIMARY KEY (page_key, field_key)
);
