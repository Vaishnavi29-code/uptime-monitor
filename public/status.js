(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var slug = location.pathname.split("/").filter(Boolean).pop();
  var $ = function (id) { return document.getElementById(id); };

  function fmtTime(iso) { return iso ? new Date(iso).toLocaleString() : "never"; }
  function fmtPct(v) { return v === null ? "n/a" : v + "%"; }
  function fmtDuration(startIso, endIso) {
    var mins = Math.max(1, Math.round((new Date(endIso) - new Date(startIso)) / 60000));
    if (mins < 60) return mins + " min";
    return Math.floor(mins / 60) + " h " + (mins % 60) + " min";
  }

  function renderChart(points) {
    var svg = $("chart");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    $("chart-empty").hidden = points.length > 0;
    svg.hidden = points.length === 0;
    if (points.length === 0) return;

    var W = 600, H = 120, gap = 4;
    var max = Math.max.apply(null, points.map(function (p) { return p.avg_ms; }));
    var bw = W / points.length;
    points.forEach(function (p, i) {
      var h = Math.max(2, Math.round((p.avg_ms / max) * (H - 4)));
      var rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", String(i * bw + gap / 2));
      rect.setAttribute("y", String(H - h));
      rect.setAttribute("width", String(Math.max(1, bw - gap)));
      rect.setAttribute("height", String(h));
      rect.setAttribute("class", "bar");
      var title = document.createElementNS(SVG_NS, "title");
      title.textContent = new Date(p.hour).toLocaleString() + ": " + p.avg_ms + " ms";
      rect.appendChild(title);
      svg.appendChild(rect);
    });
  }

  function render(data) {
    document.title = data.name + " status";
    $("name").textContent = data.name;

    var label = "No data yet", cls = "unknown";
    if (data.paused) { label = "Paused"; cls = "paused"; }
    else if (data.state === "up") { label = "Operational"; cls = "up"; }
    else if (data.state === "down") { label = "Down"; cls = "down"; }
    $("pill").textContent = label;
    $("pill").className = "pill " + cls;

    $("uptime24").textContent = fmtPct(data.uptime.last_24h);
    $("uptime7").textContent = fmtPct(data.uptime.last_7d);
    $("last").textContent = fmtTime(data.last_checked);
    renderChart(data.response_times);

    var list = $("incidents");
    while (list.firstChild) list.removeChild(list.firstChild);
    $("no-incidents").hidden = data.incidents.length > 0;
    data.incidents.forEach(function (inc) {
      var li = document.createElement("li");
      var status = inc.resolved_at
        ? "Resolved after " + fmtDuration(inc.started_at, inc.resolved_at)
        : "Ongoing";
      li.textContent = fmtTime(inc.started_at) + " - " + status + (inc.cause ? " (" + inc.cause + ")" : "");
      list.appendChild(li);
    });

    $("error").hidden = true;
    $("content").hidden = false;
  }

  function load() {
    fetch("/status/" + encodeURIComponent(slug))
      .then(function (res) {
        if (res.status === 404) throw new Error("This status page does not exist.");
        if (!res.ok) throw new Error("Could not load the status. Retrying...");
        return res.json();
      })
      .then(render)
      .catch(function (err) {
        $("error").textContent = err.message;
        $("error").hidden = false;
      });
  }

  load();
  setInterval(load, 60000);
})();