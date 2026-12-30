# Plan: exporting courses to Moodle (`.mbz`)

Goal: edit or build a course in Course Builder, click **הורד MBZ**, and restore the file in Moodle. How the export works today is in [mbz-roundtrip.md](mbz-roundtrip.md).

## Status

| Step | What you can do | Status |
|---|---|---|
| 0. Safe export | Edit pages, rename, reorder and delete in an imported course | Merged (PR 5), restored in Moodle |
| 1. Edit H5P pages | Change the text above the questions and the questions themselves | Merged (PR 6), restored in Moodle |
| 2. Add, delete, reorder questions | Inside an existing H5P activity | Merged (PR 6); adding was tried in Moodle, deleting and reordering were not |
| 3. New pages and lessons | Add them to an imported course | Built; new text and question pages work in Moodle, new lessons and page-to-H5P not tried there yet |
| 4. New courses | Export a course created in Course Builder | Built; a small course was merged into a TAU course and works |

## Rules we agreed

- A page **with questions** is one H5P activity: text, images and videos in its description, questions below. A page **without questions** is a normal Moodle page.
- New questions copy settings and button texts from a question already in the course.
- Nothing is dropped silently. The summary before the download lists what is left out.
- No database changes and no new packages.

## Step 3: new pages and lessons

1. **New page:** create the Moodle page or H5P activity and place it where it sits in the lesson.
2. **New lesson:** create the Moodle section, with its pages, in the right position.
3. **Questions added to an existing page:** replace the page with an H5P activity in the same place, with the same title and content. Links to the old page are updated.
4. **Images from the original course** used on a new page are linked to the new page as well. Other images stay as web links.

Left out for now, with a warning: a new page that holds only a notes board or word cloud, and interactive video. New forums were added after the first Moodle test.

**Done when:** automated tests pass, exports of the real backups with new pages are valid, and a sandbox file with a new page, a new H5P page and a new lesson restores in Moodle.

## Step 4: new courses

An empty TAU course file is built into the tool and used automatically, so there is no file to choose.

The template was written from the sandbox backup with everything specific removed. It holds no activities, because TAU adds the forum and Zoom to every new course.

**In Moodle:** restore the file into the empty course TAU opened, and choose **merge**, not "delete contents".

How to update it after a Moodle or H5P upgrade is in [mbz-roundtrip.md](mbz-roundtrip.md).

## Still to try in Moodle

- Placeholder images for empty banners and images: shown, and replaceable in the editor
- Pasted SharePoint links, and a new course with several lessons
- A new lesson, and questions added to an existing normal page
- Deleting a page, a lesson or a question
- Reordering questions or lessons, and renaming a lesson
- Editing an H5P activity made of one standalone question
- Restoring a large real course
