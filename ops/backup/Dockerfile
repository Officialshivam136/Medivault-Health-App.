FROM postgres:18-alpine
RUN apk add --no-cache age && mkdir /backups && chown postgres:postgres /backups
COPY --chmod=555 backup.sh /usr/local/bin/vault-backup
USER postgres
ENTRYPOINT ["/usr/local/bin/vault-backup"]
CMD ["schedule"]
