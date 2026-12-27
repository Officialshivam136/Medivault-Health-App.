FROM postgres:19-alpine
RUN apk add --no-cache openssl
COPY --chmod=555 start.sh /start.sh
ENTRYPOINT ["/start.sh"]
