#!/bin/bash
# Запуск: bash /root/claudeclaw/run_overnight.sh

cd /root/claudeclaw

# Создаём файл с промптом
cat > /tmp/overnight_prompt.txt << 'PROMPT'
You have full autonomy. Never stop, never ask for confirmation, never wait for input. Make all decisions yourself. If something fails — try alternative approach and continue to the next item.

Working directory: /root/claudeclaw
Reference: docs/superpowers/asana_FINAL_docs.md (89 pages — single source of truth for all Asana API schemas)
Current state: 43% coverage. Report: docs/asana_integration_report.md

Implement ALL remaining features. After each group run: npm run typecheck and fix all errors before moving on.

GROUP 1 — Custom Fields:
listProjectCustomFields (GET /projects/{gid}/custom_field_settings), listWorkspaceCustomFields (GET /custom_fields?workspace={gid}), getCustomField (GET /custom_fields/{gid}), createCustomField (POST /custom_fields), addEnumOption (POST /custom_fields/{gid}/enumOptions). Telegram: /asana fields <project_gid>. Claude actions: list_custom_fields, get_custom_field.

GROUP 2 — Full-text Task Search:
searchTasks (GET /workspaces/{gid}/tasks/search) with params: text, assignee, projects, completed, due_on.before, due_on.after. Enhance /asana search. Claude action: search_tasks.

GROUP 3 — Followers & Dependencies:
addFollowers/removeFollowers (POST /tasks/{gid}/addFollowers|removeFollowers), addDependencies/removeDependencies/getDependencies/getDependents. Telegram: /asana follow, /asana unfollow. Claude actions: add_followers, remove_followers, add_dependencies, remove_dependencies.

GROUP 4 — Tags:
listTags (GET /workspaces/{gid}/tags), createTag (POST /tags), addTag/removeTag (POST /tasks/{gid}/addTag|removeTag), getTasksForTag. Telegram: /asana tags, /asana tag, /asana untag. Claude actions: list_tags, add_tag, remove_tag, create_tag.

GROUP 5 — Projects full:
Dynamic workspace-wide discovery (GET /workspaces/{gid}/projects?archived=false, cache 5min, replace ASANA_PROJECT_IDS), getProject, updateProject, deleteProject, duplicateProject, createSection, getProjectTaskCounts. Claude actions: get_project, update_project, list_all_projects.

GROUP 6 — Task Operations:
setParent (POST /tasks/{gid}/setParent), addProject/removeProject (POST /tasks/{gid}/addProject|removeProject), duplicateTask (POST /tasks/{gid}/duplicate), listTasksForSection (GET /sections/{gid}/tasks), getUserTaskList. Claude actions: set_parent, add_to_project, remove_from_project, duplicate_task.

GROUP 7 — Portfolios:
listPortfolios (GET /portfolios?workspace={gid}), getPortfolio, createPortfolio, listPortfolioItems, addPortfolioItem/removePortfolioItem (POST /portfolios/{gid}/addItem|removeItem). Telegram: /asana portfolios. Claude actions: list_portfolios, get_portfolio, add_portfolio_item.

GROUP 8 — Goals:
listGoals (GET /goals?workspace={gid}), getGoal, createGoal, updateGoal, updateGoalMetric (POST /goals/{gid}/setMetricCurrentValue), addSupportingWork. Telegram: /asana goals. Claude actions: list_goals, get_goal, update_goal_progress.

GROUP 9 — Teams & Users:
listTeams (GET /workspaces/{gid}/teams), getTeam, listTeamMembers, listUsers (GET /workspaces/{gid}/users), getUser. Telegram: /asana teams, /asana users. Claude actions: list_teams, list_users, get_user.

GROUP 10 — Attachments:
getAttachment (GET /attachments/{gid}), deleteAttachment (DELETE /attachments/{gid}), URL attachment (POST /attachments resource_subtype=external). Telegram: /asana attachments <task_gid>, /asana attach-url <task_gid> <url>. Claude actions: list_attachments, delete_attachment, attach_url.

GROUP 11 — Stories:
updateStory (PUT /stories/{gid}), deleteStory (DELETE /stories/{gid}), getStory (GET /stories/{gid}). Claude actions: edit_comment, delete_comment.

GROUP 12 — Batch requests:
batchRequest (POST /batch, max 10 actions). Auto-batch consecutive Asana calls in asana-tools.ts internally.

GROUP 13 — Webhooks:
Handle heartbeat events (200 no-op), handle 410 Gone (auto-delete from DB), project-level webhooks, workspace-level webhooks. Telegram: /asana webhook register project <gid>.

GROUP 14 — API robustness:
Request timeout 15s on all asanaFetch calls, request ID logging (X-Request-Id), verify 500-504 backoff covers all codes, OAuth scope check on startup.

AFTER ALL GROUPS:
1. npm run typecheck — fix ALL errors
2. npm run build
3. cp -r /root/claudeclaw/dist/* /home/claw/claudeclaw/dist/
4. sudo systemctl restart claudeclaw
5. sudo systemctl status claudeclaw
6. Live smoke tests: GET /users/me, GET /workspaces, create task → set custom field → add follower → add tag → attach URL → complete → delete
7. Save final coverage report to docs/asana_integration_report_v3.md with new % score
8. Update CLAUDE.md and docs/asana_quick_reference.md
PROMPT

# Запускаем в screen чтобы жило без терминала
screen -dmS asana_overnight bash -c '
  cd /root/claudeclaw
  echo "Starting overnight Asana integration at $(date)" >> /tmp/overnight.log
  claude --print "$(cat /tmp/overnight_prompt.txt)" 2>&1 | tee -a /tmp/overnight.log
  echo "Finished at $(date)" >> /tmp/overnight.log
'

echo ""
echo "✅ Запущено в фоне!"
echo ""
echo "Проверить прогресс утром:"
echo "  screen -r asana_overnight"
echo "  или"
echo "  tail -f /tmp/overnight.log"
echo ""
echo "Спокойной ночи! 😴"
