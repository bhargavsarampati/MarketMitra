FROM prom/prometheus:v3.5.0
COPY monitoring/prometheus/prometheus.yml /etc/prometheus/prometheus.yml
COPY monitoring/prometheus/alerts.yml /etc/prometheus/alerts.yml
COPY monitoring/prometheus/start.sh /usr/local/bin/marketmitra-prometheus.sh
ENTRYPOINT ["/bin/sh", "/usr/local/bin/marketmitra-prometheus.sh"]
