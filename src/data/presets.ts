import type { CppPreset } from "@/types/trace";

export const CPP_PRESETS: CppPreset[] = [
  {
    id: "sem1-loops-ifelse",
    semester: "Sem 1",
    title: "Loops, If-Else & Arrays",
    subtitle: "Watch a for-loop and if/else branch step through 4 numbers",
    defaultStdin: "",
    code: `#include <iostream>

int main() {
    int nums[4] = {3, 8, 5, 2};
    int evenSum = 0;
    int oddCount = 0;

    for (int i = 0; i < 4; ++i) {
        if (nums[i] % 2 == 0) {
            evenSum += nums[i];
        } else {
            oddCount += 1;
        }
    }

    std::cout << "Even sum = " << evenSum
              << ", Odd count = " << oddCount << "\\n";
    return 0;
}`,
  },
  {
    id: "sem1-pointers-refs",
    semester: "Sem 1",
    title: "Pointers, References & Arrays",
    subtitle: "Stack frames, alias badges, contiguous array offsets & cin",
    defaultStdin: "99\n",
    code: `#include <iostream>

void swapByPtr(int* a, int* b) {
    int temp = *a;
    *a = *b;
    *b = temp;
}

int main() {
    int x = 10;
    int y = 0;
    std::cin >> y;

    int& aliasX = x;     // Reference alias to x's stack address
    int* ptr = &x;       // Pointer storing x's hex address

    aliasX += 5;         // Mutates x through alias
    swapByPtr(&x, &y);   // Pass addresses by pointer

    int arr[4] = {10, 20, 30, 40};
    int* cursor = arr;
    *(cursor + 2) = *ptr + 1;

    std::cout << "x=" << x << " y=" << y << " arr[2]=" << arr[2] << "\\n";
    return 0;
}`,
  },
  {
    id: "sem2-oop-vtables",
    semester: "Sem 2",
    title: "OOP, Inheritance & Virtual Tables",
    subtitle: "vptr dispatch, base/derived heap objects & polymorphism",
    defaultStdin: "",
    code: `#include <iostream>

class Shape {
public:
    int id;
    Shape(int i) : id(i) {}
    virtual int area() const { return 0; }
    virtual ~Shape() {}
};

class Rect : public Shape {
public:
    int width;
    int height;
    Rect(int i, int w, int h) : Shape(i), width(w), height(h) {}
    int area() const override { return width * height; }
};

int main() {
    Rect stackRect(1, 4, 5);
    Shape* poly = new Rect(2, 6, 7);

    int a1 = stackRect.area();
    int a2 = poly->area();

    std::cout << "stack=" << a1 << " poly=" << a2 << "\\n";
    delete poly;
    poly = nullptr;
    return 0;
}`,
  },
  {
    id: "sem3-linked-list-tree",
    semester: "Sem 3",
    title: "Heap Linked List & Binary Tree",
    subtitle: "Dynamic new/delete, pointer graph auto-layout & dangling state",
    defaultStdin: "",
    code: `#include <iostream>

struct Node {
    int data;
    Node* next;
};

struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
};

int main() {
    // Singly linked list on the heap
    Node* head = new Node{10, nullptr};
    head->next = new Node{20, nullptr};
    head->next->next = new Node{30, nullptr};

    // Binary tree on the heap
    TreeNode* root = new TreeNode{50, nullptr, nullptr};
    root->left = new TreeNode{25, nullptr, nullptr};
    root->right = new TreeNode{75, nullptr, nullptr};

    std::cout << "List: " << head->data << " -> " << head->next->data << "\\n";
    std::cout << "Tree root: " << root->val << "\\n";

    // Free middle/tail nodes to observe freed heap blocks
    Node* tail = head->next->next;
    delete tail;
    head->next->next = nullptr;

    delete head->next;
    delete head;
    delete root->left;
    delete root->right;
    delete root;
    return 0;
}`,
  },
  {
    id: "sem4-recursion-stack",
    semester: "Sem 4",
    title: "Recursion & Call Stack Frames",
    subtitle: "Stack growth, return addresses & frame unwinding",
    defaultStdin: "",
    code: `#include <iostream>

int factorial(int n) {
    int local = n * 10;
    if (n <= 1) {
        return 1;
    }
    int sub = factorial(n - 1);
    int result = n * sub;
    return result;
}

int main() {
    int target = 4;
    int ans = factorial(target);
    std::cout << target << "! = " << ans << "\\n";
    return 0;
}`,
  },
  {
    id: "sem5-8-threads-matrix",
    semester: "Sem 5–8",
    title: "Threads & Contiguous 2D Matrix",
    subtitle: "pthread worker IDs, shared heap buffer & row-major layout",
    defaultStdin: "",
    code: `#include <iostream>
#include <thread>

void scaleRow(int* row, int cols, int factor) {
    for (int c = 0; c < cols; ++c) {
        row[c] *= factor;
    }
}

int main() {
    int matrix[2][3] = {
        {1, 2, 3},
        {4, 5, 6}
    };

    int* heapVec = new int[3]{10, 20, 30};

    std::thread worker(scaleRow, matrix[1], 3, 10);
    scaleRow(matrix[0], 3, 2);
    worker.join();

    std::cout << "row0[1]=" << matrix[0][1]
              << " row1[1]=" << matrix[1][1] << "\\n";

    delete[] heapVec;
    return 0;
}`,
  },
];
