-- Run once as the RDS database owner, after creating the three login roles.
REVOKE ALL ON DATABASE medivault FROM PUBLIC;
GRANT CONNECT ON DATABASE medivault TO mv_migrate, mv_runtime, mv_backup;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO mv_migrate WITH GRANT OPTION;
GRANT USAGE ON SCHEMA public TO mv_runtime, mv_backup;
