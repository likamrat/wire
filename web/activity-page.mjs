// One visible roster page.
export function activityPage({ index = 0, github, githubSize = 8 }) {
    if (![index, github, githubSize].every(Number.isSafeInteger)
        || index < 0 || github < 0 || githubSize < 1) throw new TypeError("Activity paging requires complete counts.");
    const pages = Math.max(Math.ceil(github / githubSize), 1), page = Math.min(index, pages - 1);
    const githubOffset = Math.min(page * githubSize, github), githubLimit = Math.min(githubSize, github - githubOffset);
    return { index: page, pages, total: github, first: githubLimit ? githubOffset + 1 : 0,
        last: githubOffset + githubLimit, githubOffset, githubLimit };
}
