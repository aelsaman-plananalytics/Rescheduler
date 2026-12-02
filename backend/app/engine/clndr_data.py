"""Parser for P6's clndr_data, the nested-bracket blob in CALENDAR.

Shape, once the whitespace is stripped out:

    (0||CalendarData()(
      (0||DaysOfWeek()(
        (0||1()())                              day 1 = Sunday, no shifts
        (0||2()( (0||0(s|08:00|f|16:00)()) ))   day 2 = Monday
        ...
      ))
      (0||VIEW(ShowTotal|N)())
      (0||Exceptions()(
        (0||0(d|37622)())                       non-working day
        (0||1(d|45000)( (0||0(s|08:00|f|12:00)()) ))   working exception
      ))
    ))

Every node is `(<prefix>||<name>(<attributes>)(<children>))`. The prefix is
always 0 in the exports seen and carries nothing this needs. Attributes are
pipe-separated key/value pairs - `s|08:00|f|16:00`, `d|37622`, `ShowTotal|N`.

Separators are not newlines. The Programme A export separates nodes with a pair of
0x7F (DEL) bytes, other exports use ordinary line breaks, and some use neither.
Parsing therefore runs on brackets and treats 0x7F as whitespace, which is why
this is a character scanner rather than anything line-oriented.
"""

from dataclasses import dataclass, field

# 0x7F is P6's in-field line separator here; it is not whitespace to Python's
# str.isspace(), so it has to be named explicitly.
_WHITESPACE = " \t\r\n\x7f\x0b\x0c"


@dataclass
class Node:
    name: str
    attributes: dict[str, str] = field(default_factory=dict)
    children: list["Node"] = field(default_factory=list)

    def child(self, name: str) -> "Node | None":
        for node in self.children:
            if node.name == name:
                return node
        return None


class ClndrDataError(ValueError):
    """clndr_data could not be parsed - malformed brackets."""


def parse_clndr_data(text: str) -> Node | None:
    """Parse clndr_data into its node tree. None when the field is empty.

    An empty field is normal: a project calendar can carry no data of its own
    and inherit everything from its base calendar.
    """
    if not text or not text.strip(_WHITESPACE):
        return None
    nodes, _ = _parse_nodes(text, 0)
    if not nodes:
        return None
    return nodes[0]


def _skip_whitespace(text: str, i: int) -> int:
    while i < len(text) and text[i] in _WHITESPACE:
        i += 1
    return i


def _parse_nodes(text: str, i: int) -> tuple[list[Node], int]:
    """Parse a run of sibling nodes, stopping at the closing bracket of the parent."""
    nodes: list[Node] = []
    while True:
        i = _skip_whitespace(text, i)
        if i >= len(text) or text[i] != "(":
            return nodes, i
        node, i = _parse_node(text, i)
        nodes.append(node)


def _parse_node(text: str, i: int) -> tuple[Node, int]:
    if text[i] != "(":
        raise ClndrDataError(f"expected '(' at {i}")
    i += 1

    # <prefix>||<name> - the prefix is unused.
    separator = text.find("||", i)
    if separator == -1:
        raise ClndrDataError(f"node at {i} has no '||' separator")
    i = separator + 2

    name_end = text.find("(", i)
    if name_end == -1:
        raise ClndrDataError(f"node at {i} has no attribute list")
    name = text[i:name_end].strip(_WHITESPACE)

    attributes, i = _parse_attributes(text, name_end)

    i = _skip_whitespace(text, i)
    if i >= len(text) or text[i] != "(":
        raise ClndrDataError(f"node {name!r} has no child list")
    children, i = _parse_nodes(text, i + 1)

    i = _skip_whitespace(text, i)
    if i >= len(text) or text[i] != ")":
        raise ClndrDataError(f"child list of {name!r} is not closed")
    i += 1

    i = _skip_whitespace(text, i)
    if i >= len(text) or text[i] != ")":
        raise ClndrDataError(f"node {name!r} is not closed")
    return Node(name=name, attributes=attributes, children=children), i + 1


def _parse_attributes(text: str, i: int) -> tuple[dict[str, str], int]:
    """Read `(k|v|k|v)`. Attribute values never contain brackets."""
    if text[i] != "(":
        raise ClndrDataError(f"expected attribute list at {i}")
    end = text.find(")", i)
    if end == -1:
        raise ClndrDataError(f"attribute list at {i} is not closed")

    raw = text[i + 1 : end].strip(_WHITESPACE)
    if not raw:
        return {}, end + 1

    parts = raw.split("|")
    attributes: dict[str, str] = {}
    for key, value in zip(parts[::2], parts[1::2]):
        attributes[key.strip(_WHITESPACE)] = value.strip(_WHITESPACE)
    return attributes, end + 1
