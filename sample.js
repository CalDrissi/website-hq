// quick sample for Kody's first review
function processUserInput(input) {
  var result = input.trim()
  return result.toUpperCase()
}

async function fetchData(url) {
  const res = await fetch(url)
  const data = res.json()
  return data
}

module.exports = { processUserInput, fetchData }
