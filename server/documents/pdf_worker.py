"""Extract a bounded PDF excerpt from stdin in a disposable process."""

import json
import resource
import sys
from io import BytesIO


def extract(limit: int, pages_only: bool = False) -> dict[str, str]:
    from pypdf import PdfReader, overwrite_configuration
    from pypdf.errors import LimitReachedError, PdfReadError

    stream_limit = 10 * 1024 * 1024
    overwrite_configuration(
        maximum_declared_stream_length=stream_limit,
        array_based_stream_maximum_output_length=stream_limit,
        jbig2_maximum_output_length=stream_limit,
        lzw_maximum_output_length=stream_limit,
        run_length_maximum_output_length=stream_limit,
        zlib_maximum_output_length=stream_limit,
        brotli_maximum_output_length=stream_limit,
        image_maximum_buffer_size=stream_limit,
        stream_decoding_work_maximum_length=2 * stream_limit,
        stream_parsing_work_maximum_count=250_000,
        page_tree_maximum_entries=2_000,
        page_tree_maximum_page_entries=100_000,
        jbig2dec_binary=None,
    )
    try:
        reader = PdfReader(BytesIO(sys.stdin.buffer.read()))
        if reader.is_encrypted:
            return {"error": "pdf_encrypted"}
        if pages_only:
            return {"pages": len(reader.pages)}
        if len(reader.pages) > 100:
            return {"error": "pdf_too_many_pages"}

        excerpt = ""
        for page in reader.pages:
            text = page.extract_text().strip()
            if text:
                if excerpt:
                    excerpt += "\n\n"
                excerpt += text[: limit + 1 - len(excerpt)]
                if len(excerpt) > limit:
                    break
        return {"text": excerpt} if excerpt else {"error": "pdf_no_text"}
    except (LimitReachedError, MemoryError):
        return {"error": "pdf_resource_limit"}
    except (PdfReadError, ValueError, RecursionError):
        return {"error": "pdf_invalid"}


if __name__ == "__main__":
    resource.setrlimit(resource.RLIMIT_CPU, (4, 4))
    print(json.dumps(extract(int(sys.argv[1]), len(sys.argv) > 2)))
