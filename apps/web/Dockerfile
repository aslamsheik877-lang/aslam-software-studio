FROM nginx:1.29-alpine
COPY apps/web/index.html apps/web/styles.css apps/web/app.js /usr/share/nginx/html/
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY apps/web/docker-entrypoint.d/40-aslam-config.sh /docker-entrypoint.d/40-aslam-config.sh
RUN chmod +x /docker-entrypoint.d/40-aslam-config.sh
EXPOSE 80
