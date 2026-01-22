#!/bin/bash
# init.sh - Initialize Horizon Auto workspace

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "=== Horizon Auto Setup ==="
echo ""

cd "$PROJECT_DIR"

# Install dependencies
echo "Installing dependencies..."
if command -v bun &> /dev/null; then
    bun install
else
    echo "Bun not found. Installing..."
    curl -fsSL https://bun.sh/install | bash
    export PATH="$HOME/.bun/bin:$PATH"
    bun install
fi

# Create directories
echo "Creating directories..."
mkdir -p state logs .claude/skills

# Make scripts executable
echo "Setting permissions..."
chmod +x scripts/*.sh hooks/*.sh

# Copy Claude settings
echo "Configuring Claude Code..."
cp config/claude-settings.json .claude/settings.json

# Create .env if not exists
if [ ! -f .env ]; then
    echo "Creating .env from template..."
    cp config/.env.example .env
    echo ""
    echo "⚠️  IMPORTANT: Edit .env with your API keys!"
fi

# Initialize state
if [ ! -f state/trading-state.json ]; then
    echo "Initializing state..."
    echo '{"positions":[],"dailyVolume":0,"dailyDate":"'$(date +%Y-%m-%d)'","lastScan":""}' > state/trading-state.json
fi

# Create gitignore
cat > .gitignore << 'EOF'
# Environment
.env
.env.local

# State
state/
logs/

# Dependencies
node_modules/
bun.lockb

# Build
dist/

# IDE
.idea/
.vscode/
*.swp

# OS
.DS_Store
EOF

echo ""
echo "=== Setup Complete ==="
echo ""
echo "Next steps:"
echo "1. Edit .env with your API keys"
echo "2. Edit config/watchlist.json with tokens to trade"
echo "3. Run: ./scripts/start.sh --mode interactive"
echo ""
echo "For continuous trading:"
echo "  ./scripts/start.sh --mode ralph --max-iterations 100"
