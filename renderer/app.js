window.api.ping().then((reply) => {
  document.getElementById('ping').textContent = reply;
});
