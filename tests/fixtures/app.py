def load(path):
    # TODO: cache the parsed file
    data = open(path).read()
    # FIXME(ana): breaks on empty files
    return data


TODO_COUNT = 0  # NOTE: this name must not be counted as a tag
