---
name: new-blog-post
description: Create a post for the MackDin blog, from an idea to a reviewed draft and, when the user says so, to published. Runs the blog-writer agent, then the independent blog-reviewer agent, until the post is approved. Use whenever the user asks to write, create, continue, review or publish a blog post or article for the site.
---

# New blog post

You run the process. The blog-writer agent writes and publishes, and the blog-reviewer agent judges. Keep them apart: never write the review yourself, and never let the writer do it.

## 1. Agree on the post

Run `pnpm blog` for the posts being written on this computer, and `pnpm blog live --remote` for the published ones. Posts are never committed to git: `blog/` is ignored, and publishing stores a post in the site's database (D1) and its pictures in the bucket (R2).

You need a topic, a level (beginner, intermediate or advanced) and what the reader should be able to do at the end. Take what the user gave, and choose the rest yourself. Ask only if there is no topic: offer three that fit the simulator and aren't covered yet, each with a level.

If the user wants to continue a draft, start at the step it has reached. To change a published post, bring it back with `pnpm blog pull <slug> --remote`, then continue at step 2.

## 2. Write

Start the **blog-writer** agent with the topic, level, goal, anything the user asked for, and the slug if you chose one.

## 3. Review

Start a new **blog-reviewer** agent with only the slug. Don't pass on the writer's explanations or your own opinion.

- **Approved**: go to step 4.
- **Changes requested**: have the blog-writer revise it (continue the same agent if you can), then start a **new** reviewer. After three rounds without approval, stop and show the user what is still disputed.

## 4. Show the user

Start the dev server with `preview_start` (name `opencircuit`) and open `/blog/<slug>`, so that the user can see the draft. Tell them the title, level, what it teaches, what the reviewer found and what was fixed. Then ask whether to publish.

If the user asks for changes, have the writer make them and review again: any change to the text, pictures or circuits makes the approval void.

## 5. Publish

Only after the user has said yes to publishing **this** post. A request to "write a post" isn't that. Start the **blog-writer** agent in publish mode, and tell it that the user approved publishing.

`pnpm blog publish <slug> --remote` puts the post on https://mackdin.com at once, without a commit or a deploy. Report it as live only when the live page has been seen.

If an agent of that name isn't available in this session, start a general-purpose agent and tell it to follow `.claude/agents/blog-writer.md` or `.claude/agents/blog-reviewer.md`.
