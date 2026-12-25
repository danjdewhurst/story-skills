# VHS (https://github.com/charmbracelet/vhs) with Node, which its official
# image lacks, for rendering assets/demo.tape and
# assets/screenshot-continuity.tape. Both images are pinned by digest. Build
# it from the repo root, with no build context:
#   docker build -t story-skills-vhs - < assets/vhs.Dockerfile
# then run a tape as its header shows.

# node:22-bookworm-slim
FROM node@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS node

# ghcr.io/charmbracelet/vhs v2.0.1
FROM ghcr.io/charmbracelet/vhs@sha256:fa3ee7d3a83ff04336b62cb9071ba81ad6a8ef3f55942d15b3d3cc40252b961c
COPY --from=node /usr/local/bin/node /usr/local/bin/node
