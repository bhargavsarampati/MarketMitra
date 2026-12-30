FROM grafana/grafana:12.1.0
COPY monitoring/grafana/provisioning /etc/grafana/provisioning
COPY monitoring/grafana/dashboards /etc/grafana/dashboards
COPY monitoring/grafana/start.sh /usr/local/bin/marketmitra-grafana.sh
ENTRYPOINT ["/bin/sh", "/usr/local/bin/marketmitra-grafana.sh"]
