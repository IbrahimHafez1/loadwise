def normalize(labels):
    output = []
    for label in labels:
        output = output + [label.strip()]
    return output
