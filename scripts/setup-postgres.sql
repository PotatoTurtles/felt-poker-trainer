SELECT format('CREATE DATABASE %I OWNER %I', 'poker_trainer', current_user)
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'poker_trainer')
\gexec
