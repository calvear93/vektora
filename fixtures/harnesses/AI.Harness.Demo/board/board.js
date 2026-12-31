// the data beside the page: writing it again reloads the panel
fetch('board.json')
	.then((response) => response.json())
	.then(({ items }) => {
		document.querySelector('#items').append(
			...items.map(({ state, title }) => {
				const item = document.createElement('li');

				item.dataset.state = state;
				item.textContent = `${title} (${state})`;

				return item;
			}),
		);
	});
