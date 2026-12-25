# Release operations

If the user asks to create, publish, monitor, or retry an internal testing release, follow [.github/DEPLOYMENT.md](.github/DEPLOYMENT.md). Use its agent CLI procedure.

# Temporary development artifacts

Keep pull request descriptions, implementation plans, scratch notes, logs, and visual evidence outside the repository. Store them in a task-specific folder under `/tmp`. Put descriptions and verification details in the pull request body. Upload visual evidence as pull request attachments. Do not commit temporary artifacts unless the user explicitly asks. This rule does not apply to app assets or maintained documentation.

# Visual evidence for UI changes

Every pull request that changes a screen must include rendered visual evidence before merge. Follow [.github/PULL_REQUEST_TEMPLATE.md](.github/PULL_REQUEST_TEMPLATE.md) for static screens, interactions, and blocked captures.

# Main screen headings

Keep the Gaten (Home), Settings, and Analytics headings as SVG artwork. Match their lettering style, weight, and visible letter height. Keep the approved Gaten wordmark and matching tab-title letterforms. Never replace them with plain text or a font substitute.

For sizing fixes, share SVG scale, line-box, and font-scaling rules across all three headings. Account for viewBox whitespace and keep artwork proportions intact.
