function matchRoute(routes, requestPath) {
  return routes
    .filter((route) => route.enabled && (route.prefix === "/" ||
      requestPath === route.prefix || requestPath.startsWith(route.prefix + "/")))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0];
}

function buildTargetUrl(route, originalUrl) {
  const queryIndex = originalUrl.indexOf("?");
  const pathname = queryIndex < 0 ? originalUrl : originalUrl.slice(0, queryIndex);
  const query = queryIndex < 0 ? "" : originalUrl.slice(queryIndex);
  const forwardedPath = route.stripPrefix && route.prefix !== "/"
    ? pathname.slice(route.prefix.length) || "/"
    : pathname;
  return route.targetUrl + forwardedPath + query;
}

module.exports = { matchRoute, buildTargetUrl };
