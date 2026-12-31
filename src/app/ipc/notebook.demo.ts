/** A notebook with each kind of cell and of output, for the preview: as Jupyter writes it. */
export const NOTEBOOK = `{
 "cells": [
  {
   "cell_type": "markdown",
   "id": "title",
   "metadata": {},
   "source": [
    "# Visits of the week\\n",
    "\\n",
    "How many people came **each day**, and $\\\\bar{x} = \\\\frac{1}{n}\\\\sum x_i$."
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 1,
   "id": "load",
   "metadata": {},
   "outputs": [
    {
     "name": "stdout",
     "output_type": "stream",
     "text": [
      "reading \\u001b[32mvisits.csv\\u001b[0m\\n",
      "6 rows\\n"
     ]
    }
   ],
   "source": [
    "import pandas as pd\\n",
    "\\n",
    "visits = pd.read_csv('visits.csv')\\n",
    "print(len(visits), 'rows')"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 2,
   "id": "table",
   "metadata": {},
   "outputs": [
    {
     "data": {
      "text/html": [
       "<style scoped>th { text-align: left; }</style>\\n",
       "<table>\\n",
       "<thead><tr><th>day</th><th>visits</th></tr></thead>\\n",
       "<tbody><tr><td>Mon</td><td>20</td></tr>\\n",
       "<tr><td>Tue</td><td>34</td></tr></tbody>\\n",
       "</table><script>document.body.dataset.ran='yes'</script>"
      ],
      "text/plain": [
       "   day  visits"
      ]
     },
     "execution_count": 2,
     "metadata": {},
     "output_type": "execute_result"
    }
   ],
   "source": [
    "visits.head(2)"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 3,
   "id": "plot",
   "metadata": {},
   "outputs": [
    {
     "data": {
      "image/png": "iVBORw0KGgoAAAANSUhEUgAAAHgAAAA8CAIAAAAiz+n/AAAAjElEQVR42u3YsRUAEAxAwexjNCvbhRUUHsH9lzZFrkx0bSkQgAYt0KBBCzRogQadpFLb5IAGDRo0aNCPYoEGDRo0aNCgD+2CBg0aNGjQoG/8G4AGDRo0aNCgQec/GDRo0KBBgwYNGjToFdCwQIMGDRo0aFigQYMGDRo0LNCgQYMGDRoWaNCgQYP+GnoAGIC/5m/STKMAAAAASUVORK5CYII=",
      "text/plain": [
       "<Figure size 120x60>"
      ]
     },
     "metadata": {},
     "output_type": "display_data"
    }
   ],
   "source": [
    "visits.plot.bar(x='day')"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 4,
   "id": "wrong",
   "metadata": {},
   "outputs": [
    {
     "ename": "KeyError",
     "evalue": "'week'",
     "output_type": "error",
     "traceback": [
      "\\u001b[31mKeyError\\u001b[0m                 Traceback (most recent call last)",
      "\\u001b[32m      1\\u001b[0m visits[\\u001b[33m'week'\\u001b[0m]",
      "\\u001b[31mKeyError\\u001b[0m: 'week'"
     ]
    }
   ],
   "source": [
    "visits['week']"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": null,
   "id": "script",
   "metadata": {},
   "outputs": [],
   "source": [
    "%%js\\n",
    "const  total = [20,34].reduce((a,b)=>a+b)"
   ]
  }
 ],
 "metadata": {
  "kernelspec": {
   "display_name": "Python 3",
   "language": "python",
   "name": "python3"
  },
  "language_info": {
   "name": "python"
  }
 },
 "nbformat": 4,
 "nbformat_minor": 5
}
`;
